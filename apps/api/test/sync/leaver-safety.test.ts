import { describe, expect, it, vi } from 'vitest';

import { LdapSyncService } from '../../src/sync/ldap-sync.service.js';
import { makeUser, prisma } from '../setup/db.js';
import type { AuditService } from '../../src/audit/audit.service.js';
import type { DirectoryUser } from '../../src/ldap/ldap.types.js';
import type { LdapService } from '../../src/ldap/ldap.service.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import type { RoleResolverService } from '../../src/auth/role-resolver.service.js';
import type { SettingsService } from '../../src/settings/settings.service.js';
import type { UserProvisioningService } from '../../src/directory/user-provisioning.service.js';

/**
 * THE OUTAGE OF 2026-08-30, as a test.
 *
 * A schema migration had not been applied when the new image started. Every
 * `user.update` in provisioning threw P2022, the loop logged each one and
 * continued — and then the leaver pass deactivated all 69 employees and revoked
 * their sessions. Nobody could sign in. The sync's own summary said
 * `aborted: null`, and the log line above it read "Deactivated leavers".
 *
 * The safety floor did not fire because it was measuring the wrong quantity:
 * `employees.length / activeLocal.length` asks "did the DIRECTORY return enough
 * people", and the directory had answered perfectly — 69 of 69, ratio 1.0. The
 * question deactivation actually turns on is "did we manage to RECORD enough of
 * them", and that number was zero.
 */

const directoryUser = (sam: string): DirectoryUser =>
  ({
    objectGuid: `guid-${sam}`,
    samAccountName: sam,
    distinguishedName: `CN=${sam},OU=Clients-Users,DC=tejaratshayan,DC=com`,
    displayName: sam,
    email: `${sam}@tejaratshayan.com`,
    title: null,
    departmentRaw: null,
    managerDn: null,
    memberOf: [],
    memberOfComplete: true,
    userAccountControl: 512,
    isDisabled: false,
    createdAt: new Date('2024-01-01T00:00:00Z'),
    preferredLanguage: null,
    userPrincipalName: `${sam}@tejaratshayan.com`,
    // Both REQUIRED for classifyEntry to return 'employee' — a missing given
    // name or surname is 'incomplete-person', and the run then aborts on "no
    // employees" before the leaver pass is reached. The first version of these
    // tests had them null, so two of the three passed without ever executing
    // the code they were written for.
    givenName: sam.split('.')[0] ?? sam,
    surname: sam.split('.')[1] ?? 'test',
  }) as unknown as DirectoryUser;

function service(opts: {
  employees: string[];
  provision: (u: DirectoryUser) => Promise<{ userId: string; created: boolean }>;
  /**
   * The ratio floor. Defaulted away in the test that isolates the FAILURE guard,
   * because the shared test database carries active users from every other file
   * and the ratio would refuse on its own — proving nothing about the guard
   * under test.
   */
  floor?: number;
}) {
  const prismaService = { db: prisma } as unknown as PrismaService;
  const deactivate = vi.fn(async () => 0);

  const svc = new LdapSyncService(
    prismaService,
    {
      fetchAllUsers: async () => ({
        users: opts.employees.map(directoryUser),
        rawEntryCount: opts.employees.length,
        referralsIgnored: 0,
      }),
    } as unknown as LdapService,
    {
      provision: opts.provision,
      resolveManagerLinks: async () => 0,
      deactivate,
    } as unknown as UserProvisioningService,
    {
      effectiveRoles: async () => ['EMPLOYEE'],
      persistRoles: async () => ({ changed: false, before: [] }),
    } as unknown as RoleResolverService,
    { getNumber: async (_k: string, d: number) => opts.floor ?? d } as unknown as SettingsService,
    { record: async () => undefined } as unknown as AuditService,
  );

  return { svc, deactivate };
}

/** `execute` is private; the run path around it only adds the advisory lock. */
const execute = (svc: LdapSyncService): Promise<unknown> =>
  (svc as unknown as { execute(t: string, a: string | null): Promise<unknown> }).execute(
    'manual',
    null,
  );

describe('the leaver pass', () => {
  it('DEACTIVATES NOBODY when provisioning failed for anyone', async () => {
    const present = await makeUser();

    const { svc, deactivate } = service({
      employees: ['a.one', 'a.two'],
      // Exactly the production failure: the write throws for every entry.
      provision: () => Promise.reject(new Error('column User.departmentIdOverride does not exist')),
    });

    const summary = (await execute(svc)) as { deactivated: number; aborted: unknown };

    expect(deactivate).not.toHaveBeenCalled();
    expect(summary.deactivated).toBe(0);
    // And it SAYS so, rather than reporting a clean run as it did on the day.
    expect(summary.aborted).not.toBeNull();

    const still = await prisma.user.findUniqueOrThrow({ where: { id: present.id } });
    expect(still.isActive).toBe(true);
  });

  it('stops on a SINGLE failure, not only on total collapse', async () => {
    await makeUser();
    let call = 0;

    const { svc, deactivate } = service({
      employees: ['a.one', 'a.two', 'a.three'],
      provision: () => {
        call += 1;
        // One bad entry out of three — still enough to stop the leaver pass.
        if (call === 2) return Promise.reject(new Error('one malformed entry'));
        return makeUser().then((made) => ({ userId: made.id, created: false }));
      },
    });

    const summary = (await execute(svc)) as { deactivated: number };
    expect(deactivate).not.toHaveBeenCalled();
    expect(summary.deactivated).toBe(0);
  });

  it('still deactivates a real leaver when every entry provisioned cleanly', async () => {
    // Somebody active locally who the directory no longer mentions.
    const leaver = await makeUser();
    const stayers = await Promise.all([makeUser(), makeUser(), makeUser()]);
    let index = 0;

    const { svc, deactivate } = service({
      employees: stayers.map((_, i) => `stayer.${i}`),
      // Isolating the failure guard from the ratio guard: this test asserts that
      // a clean run still deactivates, not that the ratio works.
      floor: 0,
      provision: () => {
        const made = stayers[index++];
        return Promise.resolve({ userId: made?.id ?? leaver.id, created: false });
      },
    });

    await execute(svc);

    // The guard must not have turned the feature off — it only refuses when the
    // run does not understand what it saw.
    expect(deactivate).toHaveBeenCalledOnce();
    expect(deactivate.mock.calls[0]?.[0]).toContain(leaver.id);
  });
});
