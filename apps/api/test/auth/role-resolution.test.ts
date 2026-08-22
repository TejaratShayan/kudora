import { describe, expect, it } from 'vitest';

import { RoleResolverService } from '../../src/auth/role-resolver.service.js';
import { readMemberOf } from '../../src/ldap/ldap.service.js';
import { createRoleMappingSchema } from '../../src/contracts/admin.contracts.js';
import { makeUser, prisma } from '../setup/db.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import type { Entry } from 'ldapts';

/**
 * How a person ends up with the roles they have.
 *
 * Two rules do all the work, and they pull in opposite directions on purpose:
 *
 *   - a FRESH directory read REPLACES the group-derived roles, so removing
 *     somebody from an AD group actually revokes their role;
 *   - a RoleOverride is ADDITIVE and survives that replacement, because it
 *     exists for roles the directory does not model.
 *
 * The first rule is also the answer to "I set roles in the database by hand and
 * the next login undid it" — the `User.roles` column is a cache of the last
 * resolution, never an input to it.
 */

const resolver = (): RoleResolverService =>
  new RoleResolverService({ db: prisma } as unknown as PrismaService);

let counter = 0;
const groupDn = (): string =>
  `CN=Kudora Admins ${process.pid}-${++counter},OU=Groups,DC=tejaratshayan,DC=com`;

const DOMAIN_USERS = 'CN=Domain Users,CN=Users,DC=tejaratshayan,DC=com';

describe('effective roles', () => {
  it('DISCARDS a hand-edited roles column on the next login', async () => {
    // Exactly what was reported: SUPER_ADMIN written straight into the row.
    const user = await makeUser({ roles: ['SUPER_ADMIN'] });

    // A login always carries a fresh read. No mapping matches these groups.
    const roles = await resolver().effectiveRoles({
      userId: user.id,
      persistedRoles: ['SUPER_ADMIN'],
      directoryGroupDns: [DOMAIN_USERS],
      directoryGroupsComplete: true,
    });

    // Not a bug. The directory said nothing about SUPER_ADMIN, so it is gone.
    expect(roles).toEqual(['EMPLOYEE']);
  });

  it('keeps a RoleOverride across that same login — the supported way to grant', async () => {
    const user = await makeUser();
    await prisma.roleOverride.create({
      data: {
        userId: user.id,
        role: 'SUPER_ADMIN',
        reason: 'Bootstrap: first administrator',
        grantedBy: user.id,
      },
    });

    const roles = await resolver().effectiveRoles({
      userId: user.id,
      persistedRoles: [],
      directoryGroupDns: [DOMAIN_USERS],
      directoryGroupsComplete: true,
    });

    expect(roles.sort()).toEqual(['EMPLOYEE', 'SUPER_ADMIN']);
  });

  it('honours a group mapping, case- and space-insensitively', async () => {
    const dn = groupDn();
    const user = await makeUser();
    await prisma.roleMapping.create({ data: { groupDn: dn, role: 'SUPER_ADMIN', isActive: true } });

    const roles = await resolver().effectiveRoles({
      userId: user.id,
      persistedRoles: [],
      // As an admin might paste it: lowercased, with spaces after the commas.
      directoryGroupDns: [dn.toLowerCase().replaceAll(',', ', ')],
      directoryGroupsComplete: true,
    });

    expect(roles.sort()).toEqual(['EMPLOYEE', 'SUPER_ADMIN']);
  });

  /**
   * THE SILENT DEMOTION.
   *
   * AD truncates a multi-valued attribute at MaxValRange and renames it to
   * `memberOf;range=0-1499`. Read by name, `memberOf` is then absent and the
   * membership looks empty — which the replacement rule reads as "removed from
   * every group" and persists. An admin in enough groups is demoted at login by
   * a directory that never said anything of the sort.
   */
  it('will not revoke on a TRUNCATED membership read', async () => {
    const user = await makeUser({ roles: ['SUPER_ADMIN'] });

    const roles = await resolver().effectiveRoles({
      userId: user.id,
      persistedRoles: ['SUPER_ADMIN'],
      // What survived the cut: real groups, but only a prefix of the truth.
      directoryGroupDns: [DOMAIN_USERS],
      directoryGroupsComplete: false,
    });

    expect(roles.sort()).toEqual(['EMPLOYEE', 'SUPER_ADMIN']);
  });

  it('a genuinely empty membership is complete, and DOES revoke', async () => {
    const user = await makeUser({ roles: ['SUPER_ADMIN'] });

    const roles = await resolver().effectiveRoles({
      userId: user.id,
      persistedRoles: ['SUPER_ADMIN'],
      directoryGroupDns: [],
      directoryGroupsComplete: true,
    });

    // The distinction the flag exists to draw: "AD stopped talking" is not the
    // same fact as "AD says no groups", and only the second may revoke.
    expect(roles).toEqual(['EMPLOYEE']);
  });
});

describe('readMemberOf', () => {
  const entry = (attrs: Record<string, unknown>): Entry =>
    ({ dn: 'CN=Someone,DC=tejaratshayan,DC=com', ...attrs });

  it('reads the plain attribute as complete', () => {
    expect(readMemberOf(entry({ memberOf: ['CN=A,DC=x', 'CN=B,DC=x'] }))).toEqual({
      groups: ['CN=A,DC=x', 'CN=B,DC=x'],
      complete: true,
    });
  });

  it('treats an ABSENT attribute as genuinely no groups', () => {
    // AD omits empty attributes entirely, so absent really does mean none.
    expect(readMemberOf(entry({}))).toEqual({ groups: [], complete: true });
  });

  it('finds the values AD hid behind a range suffix, and flags them incomplete', () => {
    // Without this the key does not match "memberOf" and the groups vanish.
    expect(readMemberOf(entry({ 'memberOf;range=0-1499': ['CN=A,DC=x'] }))).toEqual({
      groups: ['CN=A,DC=x'],
      complete: false,
    });
  });

  it('a range ending in * is the last chunk and therefore complete', () => {
    expect(readMemberOf(entry({ 'memberOf;Range=1500-*': ['CN=Z,DC=x'] }))).toEqual({
      groups: ['CN=Z,DC=x'],
      complete: true,
    });
  });
});

/**
 * The DN box in the Access screen accepts anything DN-shaped, and an OU DN is
 * DN-shaped. Pasting the OU that HR staff sit in produces a mapping that is
 * stored, listed, active, and matches nobody — the admin sees a row that looks
 * correct and a role that never arrives.
 */
describe('role mapping validation', () => {
  it('REJECTS the OU a user sits in, which memberOf never contains', () => {
    const result = createRoleMappingSchema.safeParse({
      groupDn: 'OU=Human Resource,OU=Clients-Computers,OU=Clients,DC=tejaratshayan,DC=com',
      role: 'HR_ADMIN',
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toContain('CN=');
  });

  it('accepts a group DN inside that same OU', () => {
    const result = createRoleMappingSchema.safeParse({
      groupDn: 'CN=HR Team,OU=Human Resource,OU=Clients-Computers,OU=Clients,DC=tejaratshayan,DC=com',
      role: 'HR_ADMIN',
    });

    expect(result.success).toBe(true);
  });

  it('a group DN carrying spaces and ampersands is still fine', () => {
    // Real DNs from this directory: `CN=Business & Support,OU=Business & Support,…`
    const result = createRoleMappingSchema.safeParse({
      groupDn: 'CN=Business & Support,OU=Business & Support,DC=tejaratshayan,DC=com',
      role: 'TEAM_LEAD',
    });

    expect(result.success).toBe(true);
  });
});
