/**
 * The canonical departments, present in every environment rather than only in
 * the one that runs the seed.
 *
 * ── The bug this exists for ──────────────────────────────────────────────────
 *
 * `DEPARTMENTS` in packages/shared is the real list: eleven departments, their
 * Persian and English names, and the AD `department` strings that fold into
 * each — including the directory's own misspelling of "Bussiness & Support".
 * Only `prisma/seed.ts` ever wrote it to the database, and the seed is a
 * development fixture that also creates demo people. So production had an EMPTY
 * Department table.
 *
 * The effect was quiet and total. `DepartmentResolverService` folds an AD value
 * to a canonical slug, then looks that slug up in the table; the fold succeeded
 * and the lookup found nothing, so every person was provisioned with
 * `departmentId: null` and a `departmentRaw` nobody could see. The sync said so
 * on every run — "Unmapped AD department — queued for admin review", once per
 * department, every night — and the screens simply showed no department at all.
 *
 * ── Why reconcile rather than seed ───────────────────────────────────────────
 *
 * A one-off script has to be remembered, and the failure of forgetting it is
 * this. Running on every boot makes the table a function of the constant, so a
 * department added to `DEPARTMENTS` in a release exists after that release and
 * nobody has to be told.
 *
 * Names and sort order are UPDATED on each run, because the constant is the
 * source of truth for them. `isActive` is not: an administrator who retires a
 * department has made a decision, and a restart is not a review of it.
 */
import { Injectable, Logger } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { DEPARTMENTS } from '@kudora/shared';

import { DepartmentResolverService } from './department-resolver.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class DepartmentBootstrap implements OnModuleInit {
  private readonly logger = new Logger(DepartmentBootstrap.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly departments: DepartmentResolverService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.reconcile();
  }

  /** Separated from the hook so a test can call it without a module. */
  async reconcile(): Promise<{ departments: number; aliases: number }> {
    let aliases = 0;

    for (const department of DEPARTMENTS) {
      const row = await this.prisma.db.department.upsert({
        where: { slug: department.slug },
        // `isActive` deliberately absent: see the note above.
        update: { name: department.name, sortOrder: department.sortOrder },
        create: {
          slug: department.slug,
          name: department.name,
          sortOrder: department.sortOrder,
        },
        select: { id: true },
      });

      for (const alias of department.aliases) {
        await this.prisma.db.departmentAlias.upsert({
          where: { rawValue: alias },
          update: { departmentId: row.id },
          create: { rawValue: alias, departmentId: row.id },
        });
        aliases += 1;
      }
    }

    // The resolver caches both tables for a minute. Without this the first sync
    // after a deploy would still resolve against the table as it was at boot —
    // which, on the deploy that first creates them, is empty.
    this.departments.invalidate();

    this.logger.log({ departments: DEPARTMENTS.length, aliases }, 'Departments reconciled');
    return { departments: DEPARTMENTS.length, aliases };
  }
}
