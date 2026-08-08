/**
 * Raw AD `department` string -> canonical Department row.
 *
 * The live directory holds 17 distinct strings for 11 real departments, including
 * the misspelling "Bussiness & Support" and the case variant "Infrastructure &
 * Devops". Grouping on the raw string splits one team into two, which quietly
 * corrupts the per-head-count leaderboard normalisation — and that is the exact
 * metric small teams win on, so the bug would look like "the small teams are
 * suspiciously good" rather than like a bug.
 *
 * Resolution order, and why:
 *   1. `DepartmentAlias` in the database. Admin-editable at runtime, which is the
 *      whole point of the review queue — a new AD spelling appears, an admin maps
 *      it, and the next sync picks it up without a deploy.
 *   2. The canonical map in `@kudora/shared`, as the bootstrap for aliases the
 *      database has not been told about yet. This is not a business-rule read in a
 *      request path; it is a fallback for reference data.
 *   3. Null. Unmapped values are NEVER guessed — fuzzy-matching "Bussiness" to
 *      "Business" is right until the day a real new department is silently absorbed
 *      into an existing one.
 */
import { Injectable, Logger } from '@nestjs/common';
import { canonicalDepartmentSlug } from '@kudora/shared';

import { PrismaService } from '../prisma/prisma.service.js';
import type { TransactionClient } from '../prisma/prisma.service.js';

export interface DepartmentResolution {
  readonly departmentId: string | null;
  /** The verbatim AD value, stored for audit and for re-running the mapping later. */
  readonly departmentRaw: string | null;
  /** True when a non-empty AD value could not be mapped — feeds the review queue. */
  readonly unmapped: boolean;
}

@Injectable()
export class DepartmentResolverService {
  private readonly logger = new Logger(DepartmentResolverService.name);

  /**
   * Loaded once per sync run rather than per user: 140 entries would otherwise be
   * 280 queries for data that changes a few times a year.
   */
  private aliasCache: { byRaw: Map<string, string>; bySlug: Map<string, string>; at: number } | null = null;
  private static readonly TTL_MS = 60_000;

  constructor(private readonly prisma: PrismaService) {}

  invalidate(): void {
    this.aliasCache = null;
  }

  private async tables(tx?: TransactionClient): Promise<{
    byRaw: Map<string, string>;
    bySlug: Map<string, string>;
  }> {
    const now = Date.now();
    if (this.aliasCache !== null && now - this.aliasCache.at < DepartmentResolverService.TTL_MS) {
      return this.aliasCache;
    }

    const client = tx ?? this.prisma.db;
    const [aliases, departments] = await Promise.all([
      client.departmentAlias.findMany({ select: { rawValue: true, departmentId: true } }),
      client.department.findMany({ select: { slug: true, id: true } }),
    ]);

    const byRaw = new Map(aliases.map((a) => [a.rawValue.trim().toLowerCase(), a.departmentId]));
    const bySlug = new Map(departments.map((d) => [d.slug, d.id]));
    this.aliasCache = { byRaw, bySlug, at: now };
    return { byRaw, bySlug };
  }

  async resolve(raw: string | null, tx?: TransactionClient): Promise<DepartmentResolution> {
    const trimmed = raw === null ? null : raw.trim();
    if (trimmed === null || trimmed.length === 0) {
      return { departmentId: null, departmentRaw: null, unmapped: false };
    }

    const { byRaw, bySlug } = await this.tables(tx);

    const direct = byRaw.get(trimmed.toLowerCase());
    if (direct !== undefined) {
      return { departmentId: direct, departmentRaw: trimmed, unmapped: false };
    }

    const slug = canonicalDepartmentSlug(trimmed);
    if (slug !== null) {
      const id = bySlug.get(slug);
      if (id !== undefined) {
        return { departmentId: id, departmentRaw: trimmed, unmapped: false };
      }
    }

    this.logger.warn({ departmentRaw: trimmed }, 'Unmapped AD department — queued for admin review');
    return { departmentId: null, departmentRaw: trimmed, unmapped: true };
  }
}
