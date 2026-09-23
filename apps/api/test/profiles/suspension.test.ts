import { describe, expect, it } from 'vitest';

import { AuditService } from '../../src/audit/audit.service.js';
import { PeopleController } from '../../src/directory/people.controller.js';
import { PrincipalService } from '../../src/auth/principal.service.js';
import { RoleResolverService } from '../../src/auth/role-resolver.service.js';
import { TokenService } from '../../src/auth/token.service.js';
import { UserSuspensionController } from '../../src/profiles/people-admin.controller.js';
import { makeUser, prisma } from '../setup/db.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import type { Principal } from '../../src/auth/principal.service.js';

/**
 * Suspending an account.
 *
 * The interesting property is not that a flag can be set — it is that the flag
 * survives the nightly directory sync, and that it is checked in every place
 * that decides whether somebody exists. A suspension enforced at sign-in only
 * would leave a live session working for another fifteen minutes, and a
 * suspension stored in `isActive` would be lifted at 02:00 by a sync that found
 * the account still in AD.
 */

const request = {
  ip: '10.0.0.9',
  socket: { remoteAddress: '10.0.0.9' },
  get: (header: string) => (header.toLowerCase() === 'user-agent' ? 'vitest' : undefined),
} as never;

const asPrincipal = (id: string): Principal => ({ user: { id } }) as unknown as Principal;

function services() {
  const prismaService = { db: prisma } as unknown as PrismaService;
  const audit = new AuditService(prismaService);
  const principals = new PrincipalService(
    prismaService,
    new RoleResolverService(prismaService),
  );
  const tokens = new TokenService(testConfig(), prismaService);
  return {
    suspension: new UserSuspensionController(prismaService, audit, principals, tokens),
    people: new PeopleController(prismaService, { company: { timezone: 'Asia/Tehran' } } as unknown as AppConfigService),
    principals,
    tokens,
  };
}

/** Only the two secrets and the TTLs TokenService reads at construction. */
function testConfig() {
  return {
    auth: {
      accessSecret: 'a'.repeat(48),
      refreshSecret: 'r'.repeat(48),
      accessTtlMs: 15 * 60_000,
      refreshTtlMs: 7 * 24 * 60 * 60_000,
    },
  } as unknown as ConstructorParameters<typeof TokenService>[0];
}

describe('suspending an account', () => {
  it('SURVIVES A DIRECTORY SYNC SETTING isActive BACK TO TRUE', async () => {
    const { suspension } = services();
    const person = await makeUser({ displayName: 'Suspended Person' });
    const admin = await makeUser({ roles: ['SUPER_ADMIN'] });

    await suspension.suspend(person.id, { reason: 'Left under investigation' }, asPrincipal(admin.id), request);

    // Exactly what the nightly sync does when it finds the account in AD.
    await prisma.user.update({ where: { id: person.id }, data: { isActive: true } });

    const after = await prisma.user.findUniqueOrThrow({ where: { id: person.id } });
    // The whole reason this is a separate column. Stored in `isActive`, the
    // suspension would have been lifted by breakfast.
    expect(after.suspendedAt).not.toBeNull();
    expect(after.isActive).toBe(true);
  });

  it('REMOVES THE PERSON FROM SEARCH AND THE DIRECTORY', async () => {
    const { suspension, people } = services();
    const person = await makeUser({ displayName: 'Vanishing Colleague' });
    const admin = await makeUser({ roles: ['SUPER_ADMIN'] });

    expect((await people.list('vanishing')).length).toBe(1);

    await suspension.suspend(person.id, { reason: 'Contract ended early' }, asPrincipal(admin.id), request);

    expect(await people.list('vanishing')).toEqual([]);
    expect((await people.list()).some((p) => p.id === person.id)).toBe(false);
  });

  it('DROPS THEM OFF THE LEADERBOARD', async () => {
    const { suspension, people } = services();
    const person = await makeUser({ displayName: 'Ranked Person' });
    const admin = await makeUser({ roles: ['SUPER_ADMIN'] });

    await suspension.suspend(person.id, { reason: 'Suspended pending review' }, asPrincipal(admin.id), request);

    expect((await people.leaderboard()).some((r) => r.user.id === person.id)).toBe(false);
  });

  it('ENDS A LIVE SESSION RATHER THAN WAITING FOR THE TOKEN TO EXPIRE', async () => {
    const { suspension, principals } = services();
    const person = await makeUser({ displayName: 'Signed In Already' });
    const admin = await makeUser({ roles: ['SUPER_ADMIN'] });

    // Warm the principal cache, as any authenticated request would.
    await principals.load(person.id);

    await suspension.suspend(person.id, { reason: 'Credentials shared' }, asPrincipal(admin.id), request);

    // Access tokens live fifteen minutes and are verified without a database
    // read; this is the only thing standing between a suspension and a working
    // session.
    await expect(principals.load(person.id)).rejects.toThrow(/deactivated/i);
  });

  it('REVOKES THE REFRESH TOKENS, NOT JUST THE CACHED PRINCIPAL', async () => {
    const { suspension, tokens } = services();
    const person = await makeUser({ displayName: 'Two Devices' });
    const admin = await makeUser({ roles: ['SUPER_ADMIN'] });

    // A laptop and a phone: two families, both live.
    const laptop = await tokens.issueRefreshToken({ userId: person.id });
    const phone = await tokens.issueRefreshToken({ userId: person.id });

    await suspension.suspend(person.id, { reason: 'Credentials shared' }, asPrincipal(admin.id), request);

    // The refresh path re-loads the principal and would have refused anyway;
    // this asserts the rows agree, so a future change there cannot reopen a
    // door the administrator believes is shut.
    expect((await tokens.findRefreshToken(laptop.token))?.revokedAt).not.toBeNull();
    expect((await tokens.findRefreshToken(phone.token))?.revokedAt).not.toBeNull();
  });

  it('REFUSES TO SUSPEND WITHOUT A REASON, AT THE DATABASE', async () => {
    const person = await makeUser();

    // The service requires one; this proves the row cannot exist even if a
    // future caller forgets. An unexplained lockout is unanswerable weeks later.
    await expect(
      prisma.user.update({ where: { id: person.id }, data: { suspendedAt: new Date() } }),
    ).rejects.toThrow();
  });

  it('WILL NOT LET AN ADMIN SUSPEND THEMSELVES', async () => {
    const { suspension } = services();
    const admin = await makeUser({ roles: ['SUPER_ADMIN'] });

    // Locking yourself out of the only role that can unlock anybody.
    await expect(
      suspension.suspend(admin.id, { reason: 'Testing' }, asPrincipal(admin.id), request),
    ).rejects.toThrow(/your own account/i);
  });

  it('IS NOT REPEATABLE, AND RESTORING TWICE IS NOT EITHER', async () => {
    const { suspension } = services();
    const person = await makeUser();
    const admin = await makeUser({ roles: ['SUPER_ADMIN'] });

    await suspension.suspend(person.id, { reason: 'First' }, asPrincipal(admin.id), request);
    await expect(
      suspension.suspend(person.id, { reason: 'Second' }, asPrincipal(admin.id), request),
    ).rejects.toThrow(/already suspended/i);

    await suspension.restore(person.id, asPrincipal(admin.id), request);
    await expect(suspension.restore(person.id, asPrincipal(admin.id), request)).rejects.toThrow(
      /not suspended/i,
    );
  });

  it('RESTORING CLEARS THE REASON AND LETS THEM BACK INTO SEARCH', async () => {
    const { suspension, people } = services();
    const person = await makeUser({ displayName: 'Returning Colleague' });
    const admin = await makeUser({ roles: ['SUPER_ADMIN'] });

    await suspension.suspend(person.id, { reason: 'Away' }, asPrincipal(admin.id), request);
    await suspension.restore(person.id, asPrincipal(admin.id), request);

    const row = await prisma.user.findUniqueOrThrow({ where: { id: person.id } });
    expect(row.suspendedAt).toBeNull();
    expect(row.suspendedReason).toBeNull();
    expect(row.suspendedById).toBeNull();
    expect((await people.list('returning')).length).toBe(1);
  });

  it('LISTS WHO IS SUSPENDED AND WHY', async () => {
    const { suspension } = services();
    const person = await makeUser({ displayName: 'On The List' });
    const admin = await makeUser({ roles: ['SUPER_ADMIN'] });

    await suspension.suspend(person.id, { reason: 'Under review' }, asPrincipal(admin.id), request);

    const rows = await suspension.list();
    const row = rows.find((r) => r.id === person.id);
    expect(row?.suspendedReason).toBe('Under review');
    expect(row?.suspendedBy?.id).toBe(admin.id);
  });
});
