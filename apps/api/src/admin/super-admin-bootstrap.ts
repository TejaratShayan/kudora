/**
 * The first administrator, without a hardcoded account or a hand-run INSERT.
 *
 * Every route on AccessAdminController requires SUPER_ADMIN — including the one
 * that creates role mappings. On a fresh deployment against a real directory
 * that is a closed loop: nobody holds the role, so nobody can grant it, so the
 * Access screen can never be opened. The seed's `kudora.admin` does not help,
 * because it is reachable only through the dev-login bypass that production
 * refuses to boot with.
 *
 * The three ways out were a hardcoded identity in the source, an INSERT run by
 * hand against the production database, or naming the AD group in config. Only
 * the third leaves the directory as the source of truth, survives a rebuild,
 * and can be changed without a migration or a psql session.
 *
 * APPLIED ONCE, and that is the important half. If a mapping already exists for
 * this DN it is left untouched — its role, its active flag, all of it. The
 * admin panel is authoritative after first run, exactly as the Setting table is
 * for business rules, so an administrator who deliberately deactivates this
 * mapping does not find it switched back on at the next restart. Pointing the
 * variable at a different group is then the config-only way back in.
 */
import { Injectable, Logger } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { AUDIT_ACTIONS } from '@kudora/shared';

import { AppConfigService } from '../config/config.service.js';
import { AuditService } from '../audit/audit.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { normaliseDn } from '../auth/role-resolver.service.js';

@Injectable()
export class SuperAdminBootstrap implements OnModuleInit {
  private readonly logger = new Logger(SuperAdminBootstrap.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.apply();
  }

  /** Separated from the hook so a test can call it without standing up a module. */
  async apply(): Promise<'unset' | 'created' | 'exists'> {
    const groupDn = this.config.bootstrapSuperAdminGroupDn;
    if (groupDn === null) return 'unset';

    /*
     * Matched the way role resolution matches, not by string equality. A DN that
     * differs only in case or in the spaces after its commas is the SAME group,
     * and creating a second row for it would leave two mappings that both look
     * right in the panel and one of which was written by a config value nobody
     * remembers setting.
     */
    const existing = await this.prisma.db.roleMapping.findMany({
      select: { id: true, groupDn: true, role: true, isActive: true },
    });
    const target = normaliseDn(groupDn);
    const match = existing.find((m) => normaliseDn(m.groupDn) === target);

    if (match !== undefined) {
      // Deliberately not repaired. A mapping that an administrator changed or
      // switched off is their decision, and a restart is not a review of it.
      this.logger.log(
        { groupDn: match.groupDn, role: match.role, isActive: match.isActive },
        'Bootstrap super-admin group already mapped; leaving it as configured',
      );
      return 'exists';
    }

    const created = await this.prisma.db.roleMapping.create({
      data: { groupDn, role: 'SUPER_ADMIN', isActive: true },
      select: { id: true },
    });

    // No actor: this was the configuration talking, not a person. The change log
    // is where an administrator finds out that a role mapping appeared without
    // anybody creating it.
    await this.audit.record({
      action: AUDIT_ACTIONS.roleMappingChanged,
      entityType: 'RoleMapping',
      entityId: created.id,
      actorId: null,
      after: { groupDn, role: 'SUPER_ADMIN', isActive: true, source: 'bootstrap_config' },
    });

    this.logger.warn(
      { groupDn },
      'Created the bootstrap SUPER_ADMIN role mapping from BOOTSTRAP_SUPER_ADMIN_GROUP_DN',
    );
    return 'created';
  }
}
