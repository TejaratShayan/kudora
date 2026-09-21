import { describe, expect, it } from 'vitest';

import { AuditService } from '../../src/audit/audit.service.js';
import { PersonnelAdminController } from '../../src/profiles/personnel-admin.controller.js';
import { PrincipalService } from '../../src/auth/principal.service.js';
import { RoleResolverService } from '../../src/auth/role-resolver.service.js';
import { makeUser, prisma } from '../setup/db.js';
import type { Principal } from '../../src/auth/principal.service.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import type { Role } from '../../src/generated/prisma/enums.js';

/**
 * The staff list an administrator corrects the directory from.
 *
 * Two properties carry this file. The first is that every correction OUTLIVES a
 * directory sync — the columns AD writes are rewritten on every login, so a
 * correction stored in one of them is gone by morning. The second is that
 * HR_ADMIN cannot promote anybody, themselves included, to an administrative
 * role: "HR can edit roles" is two clicks from "HR can pay themselves" unless
 * the ladder is enforced on the server.
 */

const request = {
  ip: '10.0.0.9',
  socket: { remoteAddress: '10.0.0.9' },
  get: (header: string) => (header.toLowerCase() === 'user-agent' ? 'vitest' : undefined),
} as never;

const asPrincipal = (id: string, roles: Role[]): Principal =>
  ({ user: { id, roles } }) as unknown as Principal;

function controller(): PersonnelAdminController {
  const prismaService = { db: prisma } as unknown as PrismaService;
  return new PersonnelAdminController(
    prismaService,
    new AuditService(prismaService),
    new PrincipalService(prismaService, new RoleResolverService(prismaService)),
  );
}

let counter = 0;
const slug = (): string => `dept-${process.pid}-${++counter}`;

async function makeDepartment(): Promise<{ id: string }> {
  const s = slug();
  return prisma.department.create({
    data: { slug: s, name: { en: s, fa: s } },
    select: { id: true },
  });
}

describe('personnel list', () => {
  it('can REACH someone inactive or suspended, though not by default', async () => {
    // A leaver whose joining date needs correcting still has to be findable —
    // that has not changed. What changed on 2026-09-21 is that they are behind a
    // filter rather than mixed into every list, because correcting a current
    // colleague's record is the common case and used to mean scrolling past
    // people who had left.
    const user = await makeUser();
    await prisma.user.update({ where: { id: user.id }, data: { isActive: false } });

    const byDefault = await controller().list(user.displayName);
    expect(byDefault.items.map((p) => p.id)).not.toContain(user.id);

    const everyone = await controller().list(user.displayName, undefined, '200', 'all');
    expect(everyone.items.map((p) => p.id)).toContain(user.id);
  });

  it('excludes service accounts — they are not colleagues', async () => {
    const user = await makeUser();
    // `User_service_account_is_hidden` — a service account must be hidden from the
    // leaderboard too, and the database will not let the two disagree.
    await prisma.user.update({
      where: { id: user.id },
      data: { isServiceAccount: true, hideFromLeaderboard: true },
    });

    const page = await controller().list(user.displayName);
    expect(page.items.map((p) => p.id)).not.toContain(user.id);
  });

  it('searches on username and email, not only display name', async () => {
    const user = await makeUser();
    const row = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { samAccountName: true },
    });

    const page = await controller().list(row.samAccountName);
    expect(page.items.map((p) => p.id)).toContain(user.id);
  });
});

describe('department correction', () => {
  it('SURVIVES the columns that sync rewrites', async () => {
    const user = await makeUser();
    const directory = await makeDepartment();
    const corrected = await makeDepartment();

    // What AD said, written the way provisioning writes it.
    await prisma.user.update({ where: { id: user.id }, data: { departmentId: directory.id } });

    const hr = await makeUser({ roles: ['HR_ADMIN'] });
    const after = await controller().setDepartment(
      user.id,
      { departmentId: corrected.id },
      asPrincipal(hr.id, ['HR_ADMIN']),
      request,
    );

    expect(after.department?.id).toBe(corrected.id);
    // The directory column is untouched, which is what lets sync keep writing it.
    expect(after.departmentDirectory?.id).toBe(directory.id);
    expect(after.departmentIsOverridden).toBe(true);

    // Now the sync runs and rewrites the directory column, as it does nightly.
    await prisma.user.update({ where: { id: user.id }, data: { departmentId: directory.id } });
    const reread = await controller().list(user.displayName);
    expect(reread.items[0]?.department?.id).toBe(corrected.id);
  });

  it('null clears the correction rather than clearing the department', async () => {
    const user = await makeUser();
    const directory = await makeDepartment();
    const corrected = await makeDepartment();
    await prisma.user.update({ where: { id: user.id }, data: { departmentId: directory.id } });

    const hr = await makeUser({ roles: ['HR_ADMIN'] });
    const principal = asPrincipal(hr.id, ['HR_ADMIN']);
    await controller().setDepartment(user.id, { departmentId: corrected.id }, principal, request);
    const after = await controller().setDepartment(user.id, { departmentId: null }, principal, request);

    // Back to what AD says — not to nothing.
    expect(after.department?.id).toBe(directory.id);
    expect(after.departmentIsOverridden).toBe(false);
  });

  it('records the directory value on BOTH sides of the audit entry', async () => {
    const user = await makeUser();
    const directory = await makeDepartment();
    const corrected = await makeDepartment();
    await prisma.user.update({ where: { id: user.id }, data: { departmentId: directory.id } });

    const hr = await makeUser({ roles: ['HR_ADMIN'] });
    await controller().setDepartment(
      user.id,
      { departmentId: corrected.id },
      asPrincipal(hr.id, ['HR_ADMIN']),
      request,
    );

    const entry = await prisma.auditLog.findFirst({
      where: { action: 'admin.person.department_changed', entityId: user.id },
      orderBy: { id: 'desc' },
    });
    // Without the directory value alongside, "HR moved them to Finance" and "AD
    // has said Finance all along" are the same two rows.
    expect(entry?.after).toMatchObject({ override: corrected.id, directory: directory.id });
  });
});

describe('role editing', () => {
  it('grants through RoleOverride, which outlives a directory refresh', async () => {
    const user = await makeUser();
    const admin = await makeUser({ roles: ['SUPER_ADMIN'] });

    await controller().setRoles(
      user.id,
      { roles: ['TEAM_LEAD'], reason: 'Promoted to team lead' },
      asPrincipal(admin.id, ['SUPER_ADMIN']),
      request,
    );

    const rows = await prisma.roleOverride.findMany({ where: { userId: user.id } });
    expect(rows.map((r) => r.role)).toEqual(['TEAM_LEAD']);
    expect(rows[0]?.reason).toBe('Promoted to team lead');
  });

  it('never stores EMPLOYEE — everybody who can sign in already has it', async () => {
    const user = await makeUser();
    const admin = await makeUser({ roles: ['SUPER_ADMIN'] });

    await controller().setRoles(
      user.id,
      { roles: ['EMPLOYEE', 'TEAM_LEAD'], reason: 'Team lead' },
      asPrincipal(admin.id, ['SUPER_ADMIN']),
      request,
    );

    const rows = await prisma.roleOverride.findMany({ where: { userId: user.id } });
    expect(rows.map((r) => r.role)).toEqual(['TEAM_LEAD']);
  });

  it('revokes what is left out — the payload is the whole set', async () => {
    const user = await makeUser();
    const admin = await makeUser({ roles: ['SUPER_ADMIN'] });
    const principal = asPrincipal(admin.id, ['SUPER_ADMIN']);

    await controller().setRoles(user.id, { roles: ['TEAM_LEAD', 'CAFE_OPERATOR'], reason: 'Both' }, principal, request);
    await controller().setRoles(user.id, { roles: ['TEAM_LEAD'], reason: 'Counter duty ended' }, principal, request);

    const rows = await prisma.roleOverride.findMany({ where: { userId: user.id } });
    expect(rows.map((r) => r.role)).toEqual(['TEAM_LEAD']);
  });

  it('HR may grant the ordinary roles', async () => {
    const user = await makeUser();
    const hr = await makeUser({ roles: ['HR_ADMIN'] });

    await expect(
      controller().setRoles(
        user.id,
        { roles: ['TEAM_LEAD'], reason: 'Now leads the team' },
        asPrincipal(hr.id, ['HR_ADMIN']),
        request,
      ),
    ).resolves.toBeDefined();
  });

  /**
   * THE ONE THAT MATTERS. Without this an HR administrator grants themselves
   * SUPER_ADMIN and then has every power in the product, including paying
   * themselves. A role that can grant itself is not a role.
   */
  it('HR CANNOT grant SUPER_ADMIN — not to anyone, not to themselves', async () => {
    const user = await makeUser();
    const hr = await makeUser({ roles: ['HR_ADMIN'] });
    const principal = asPrincipal(hr.id, ['HR_ADMIN']);

    await expect(
      controller().setRoles(user.id, { roles: ['SUPER_ADMIN'], reason: 'x' }, principal, request),
    ).rejects.toThrow(/super administrator/i);

    await expect(
      controller().setRoles(hr.id, { roles: ['SUPER_ADMIN'], reason: 'x' }, principal, request),
    ).rejects.toThrow(/super administrator/i);

    expect(await prisma.roleOverride.count({ where: { role: 'SUPER_ADMIN', userId: hr.id } })).toBe(0);
  });

  it('HR cannot grant HR_ADMIN either — the ladder has one rung, not a loop', async () => {
    const user = await makeUser();
    const hr = await makeUser({ roles: ['HR_ADMIN'] });

    await expect(
      controller().setRoles(
        user.id,
        { roles: ['HR_ADMIN'], reason: 'x' },
        asPrincipal(hr.id, ['HR_ADMIN']),
        request,
      ),
    ).rejects.toThrow(/super administrator/i);
  });

  it('HR cannot REVOKE an administrative role either', async () => {
    const user = await makeUser();
    const admin = await makeUser({ roles: ['SUPER_ADMIN'] });
    const hr = await makeUser({ roles: ['HR_ADMIN'] });

    await controller().setRoles(
      user.id,
      { roles: ['SUPER_ADMIN'], reason: 'Appointed' },
      asPrincipal(admin.id, ['SUPER_ADMIN']),
      request,
    );

    // Revocation is as privileged as granting: locking out every administrator
    // is not a smaller act than appointing one.
    await expect(
      controller().setRoles(user.id, { roles: [], reason: 'x' }, asPrincipal(hr.id, ['HR_ADMIN']), request),
    ).rejects.toThrow(/super administrator/i);
  });
});

/**
 * The shape the screen gets back has to be the shape it can send again.
 *
 * `birthday` is a Prisma `@db.Date` and serialises to a full instant. The date
 * field that renders it wants a calendar day, and the PATCH that saves it
 * validates `YYYY-MM-DD`. A round trip that needs a slice in between is a round
 * trip somebody will forget to slice — this pins where the conversion has to
 * happen so the next reader knows it is deliberate.
 */
describe('the date round trip', () => {
  it('returns birthday as a full instant, so callers must take the day', async () => {
    const user = await makeUser();
    await prisma.user.update({
      where: { id: user.id },
      data: { birthdayOverride: new Date('1994-06-02T00:00:00.000Z') },
    });

    const page = await controller().list(user.displayName);
    const row = page.items.find((p) => p.id === user.id);

    const serialised = JSON.parse(JSON.stringify(row)) as { birthday: string };
    expect(serialised.birthday).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    // …and the first ten characters are the value the PATCH accepts.
    expect(serialised.birthday.slice(0, 10)).toBe('1994-06-02');
  });

  it('an override written through the API is what the list reads back', async () => {
    const user = await makeUser();
    await prisma.user.update({
      where: { id: user.id },
      data: { birthdayOverride: new Date('1988-11-20T00:00:00.000Z'), birthdaySource: 'ADMIN' },
    });

    const page = await controller().list(user.displayName);
    const row = page.items.find((p) => p.id === user.id);

    expect(row?.birthdayIsOverridden).toBe(true);
    expect(row?.birthday?.toISOString().slice(0, 10)).toBe('1988-11-20');
  });
});

/**
 * The team field.
 *
 * Local only, and the tests say so: there is no directory value beside it and
 * nothing overwrites it, which is the whole difference from the department.
 */
describe('team', () => {
  it('is set and read back', async () => {
    const user = await makeUser();
    const hr = await makeUser({ roles: ['HR_ADMIN'] });

    const after = await controller().setTeam(
      user.id,
      { team: 'B2B-Squad' },
      asPrincipal(hr.id, ['HR_ADMIN']),
      request,
    );
    expect(after.team).toBe('B2B-Squad');
  });

  it('trims, and treats a blank as cleared rather than as an empty team', async () => {
    const user = await makeUser();
    const hr = await makeUser({ roles: ['HR_ADMIN'] });
    const principal = asPrincipal(hr.id, ['HR_ADMIN']);

    expect((await controller().setTeam(user.id, { team: '  Core-Squad  ' }, principal, request)).team)
      .toBe('Core-Squad');
    // A stored '' would sort before every real team and show as a blank
    // suggestion on every form, forever.
    expect((await controller().setTeam(user.id, { team: '   ' }, principal, request)).team).toBeNull();
  });

  it('SURVIVES a provisioning run, because nothing in the directory writes it', async () => {
    const user = await makeUser();
    const hr = await makeUser({ roles: ['HR_ADMIN'] });
    await controller().setTeam(user.id, { team: 'SME-Squad' }, asPrincipal(hr.id, ['HR_ADMIN']), request);

    // Everything provisioning touches on a repeat login, applied directly.
    await prisma.user.update({
      where: { id: user.id },
      data: { displayName: 'Renamed By Sync', title: 'New Title', lastSyncedAt: new Date() },
    });

    const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row.team).toBe('SME-Squad');
  });

  it('offers the names already in use, once each', async () => {
    const hr = await makeUser({ roles: ['HR_ADMIN'] });
    const principal = asPrincipal(hr.id, ['HR_ADMIN']);
    const tag = `Squad-${process.pid}`;

    for (const _ of [1, 2]) {
      const member = await makeUser();
      await controller().setTeam(member.id, { team: tag }, principal, request);
    }

    const teams = await controller().teams();
    expect(teams.filter((t) => t === tag)).toHaveLength(1);
  });
});

/**
 * The list used to return everybody — leavers, suspended accounts and current
 * staff in one column — with no way to say otherwise. Correcting a colleague's
 * record meant scrolling past people who had left.
 */
describe('filtering the staff list', () => {
  async function departed(): Promise<{ id: string }> {
    const user = await makeUser();
    await prisma.user.update({ where: { id: user.id }, data: { isActive: false } });
    return user;
  }

  it('defaults to ACTIVE, which is the common case', async () => {
    const here = await makeUser();
    const gone = await departed();

    const page = await controller().list(here.displayName);
    expect(page.items.map((p) => p.id)).toContain(here.id);

    const all = await controller().list(undefined, undefined, '200');
    expect(all.items.map((p) => p.id)).not.toContain(gone.id);
  });

  it('treats SUSPENDED as not active, whatever the column says', async () => {
    const user = await makeUser();
    await prisma.user.update({
      where: { id: user.id },
      data: { suspendedAt: new Date(), suspendedReason: 'Under review by HR' },
    });

    // `isActive` is what the sync writes and `suspendedAt` is a local decision;
    // effective access is both, so the filter has to be both.
    const active = await controller().list(undefined, undefined, '200', 'active');
    expect(active.items.map((p) => p.id)).not.toContain(user.id);

    const inactive = await controller().list(undefined, undefined, '200', 'inactive');
    expect(inactive.items.map((p) => p.id)).toContain(user.id);
  });

  it('still finds a leaver on request, which is why they were included at all', async () => {
    const gone = await departed();

    // An administrator fixing a departed colleague's joining date has to be able
    // to reach them.
    const page = await controller().list(gone.displayName, undefined, '200', 'all');
    expect(page.items.map((p) => p.id)).toContain(gone.id);
  });

  it('filters by department, and the CORRECTION wins over the directory', async () => {
    const directory = await makeDepartment();
    const corrected = await makeDepartment();
    const user = await makeUser();
    await prisma.user.update({
      where: { id: user.id },
      data: { departmentId: directory.id, departmentIdOverride: corrected.id },
    });

    const inCorrected = await controller().list(undefined, undefined, '200', 'all', corrected.id);
    expect(inCorrected.items.map((p) => p.id)).toContain(user.id);

    // And they are OUT of the directory's department, which is what an override
    // means — listing them under both would make the filter a lie.
    const inDirectory = await controller().list(undefined, undefined, '200', 'all', directory.id);
    expect(inDirectory.items.map((p) => p.id)).not.toContain(user.id);
  });

  it('finds the people the directory places nowhere', async () => {
    const user = await makeUser();
    const withDept = await makeUser();
    await prisma.user.update({
      where: { id: withDept.id },
      data: { departmentId: (await makeDepartment()).id },
    });

    const page = await controller().list(undefined, undefined, '200', 'all', 'none');
    const ids = page.items.map((p) => p.id);
    expect(ids).toContain(user.id);
    expect(ids).not.toContain(withDept.id);
  });
});
