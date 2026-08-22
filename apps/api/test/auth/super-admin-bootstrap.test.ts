import { describe, expect, it } from 'vitest';

import { AuditService } from '../../src/audit/audit.service.js';
import { SuperAdminBootstrap } from '../../src/admin/super-admin-bootstrap.js';
import { prisma } from '../setup/db.js';
import type { AppConfigService } from '../../src/config/config.service.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * Appointing the first administrator.
 *
 * The deadlock this exists for: every route that creates a role mapping requires
 * SUPER_ADMIN, so on a fresh deployment against a real directory the Access
 * screen can never be opened by anybody. The escape is a group DN in config —
 * not a hardcoded account, and not an INSERT run against production by hand.
 */

const bootstrap = (groupDn: string | null): SuperAdminBootstrap => {
  const prismaService = { db: prisma } as unknown as PrismaService;
  return new SuperAdminBootstrap(
    { bootstrapSuperAdminGroupDn: groupDn } as unknown as AppConfigService,
    prismaService,
    new AuditService(prismaService),
  );
};

let counter = 0;
const groupDn = (): string =>
  `CN=Kudora Super Admins ${process.pid}-${++counter},OU=Global Groups,DC=tejaratshayan,DC=com`;

describe('super-admin bootstrap', () => {
  it('does nothing at all when the variable is unset', async () => {
    const before = await prisma.roleMapping.count();
    expect(await bootstrap(null).apply()).toBe('unset');
    expect(await prisma.roleMapping.count()).toBe(before);
  });

  it('creates the mapping, so the first admin arrives by signing in', async () => {
    const dn = groupDn();
    expect(await bootstrap(dn).apply()).toBe('created');

    const row = await prisma.roleMapping.findUnique({ where: { groupDn: dn } });
    expect(row?.role).toBe('SUPER_ADMIN');
    expect(row?.isActive).toBe(true);
  });

  it('records it in the change log, with no actor — the config did this', async () => {
    const dn = groupDn();
    await bootstrap(dn).apply();

    const entry = await prisma.auditLog.findFirst({
      where: { action: 'admin.role_mapping.changed', entityType: 'RoleMapping' },
      orderBy: { id: 'desc' },
    });
    expect(entry?.actorId).toBeNull();
    expect(entry?.after).toMatchObject({ groupDn: dn, source: 'bootstrap_config' });
  });

  it('is idempotent — a restart does not add a second row', async () => {
    const dn = groupDn();
    await bootstrap(dn).apply();
    expect(await bootstrap(dn).apply()).toBe('exists');

    expect(await prisma.roleMapping.count({ where: { groupDn: dn } })).toBe(1);
  });

  it('matches an existing row the way ROLE RESOLUTION does, not by string equality', async () => {
    const dn = groupDn();
    await prisma.roleMapping.create({ data: { groupDn: dn, role: 'SUPER_ADMIN', isActive: true } });

    // Same group, retyped: lowercased, with spaces after the commas. A second row
    // here would leave two mappings that both look right in the panel.
    expect(await bootstrap(dn.toLowerCase().replaceAll(',', ', ')).apply()).toBe('exists');
    expect(await prisma.roleMapping.count({ where: { groupDn: dn } })).toBe(1);
  });

  /**
   * THE PROPERTY THAT MAKES THE PANEL AUTHORITATIVE. An administrator who turns
   * this mapping off has made a decision; a restart is not a review of it.
   */
  it('does NOT switch a deactivated mapping back on', async () => {
    const dn = groupDn();
    await prisma.roleMapping.create({ data: { groupDn: dn, role: 'SUPER_ADMIN', isActive: false } });

    expect(await bootstrap(dn).apply()).toBe('exists');
    const row = await prisma.roleMapping.findUnique({ where: { groupDn: dn } });
    expect(row?.isActive).toBe(false);
  });

  it('does not overwrite a role an administrator changed', async () => {
    const dn = groupDn();
    await prisma.roleMapping.create({ data: { groupDn: dn, role: 'HR_ADMIN', isActive: true } });

    expect(await bootstrap(dn).apply()).toBe('exists');
    const row = await prisma.roleMapping.findUnique({ where: { groupDn: dn } });
    expect(row?.role).toBe('HR_ADMIN');
  });
});
