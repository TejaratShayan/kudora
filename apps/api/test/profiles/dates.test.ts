import { describe, expect, it } from 'vitest';

import { AuditService } from '../../src/audit/audit.service.js';
import { PeopleAdminController } from '../../src/profiles/people-admin.controller.js';
import { makeUser, prisma } from '../setup/db.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import type { Principal } from '../../src/auth/principal.service.js';

/**
 * Correcting a birthday and a joining date.
 *
 * The override columns and their "sync never touches these" comment have been in
 * the schema since celebrations; profiles and the celebrations rail read them.
 * Nothing wrote one until now, so these tests are mostly about the distinction
 * that makes overrides worth having: a correction must survive the directory,
 * and withdrawing a correction must restore the directory value rather than
 * blanking the field.
 */

/** Enough of an Express request for `fingerprintOf`, which calls `.get()`. */
const request = {
  ip: '10.0.0.9',
  socket: { remoteAddress: '10.0.0.9' },
  get: (header: string) => (header.toLowerCase() === 'user-agent' ? 'vitest' : undefined),
} as never;

function controller(): PeopleAdminController {
  const prismaService = { db: prisma } as unknown as PrismaService;
  return new PeopleAdminController(prismaService, new AuditService(prismaService));
}

const asPrincipal = (id: string): Principal => ({ user: { id } }) as unknown as Principal;

describe('date corrections', () => {
  it('AN OVERRIDE WINS OVER THE DIRECTORY VALUE', async () => {
    const person = await makeUser();
    await prisma.user.update({
      where: { id: person.id },
      data: { birthday: new Date('1990-01-01T12:00:00Z') },
    });

    const updated = await controller().updatePerson(
      person.id,
      { birthday: '1992-05-12' },
      asPrincipal(person.id),
      request,
    );

    // The directory column is left exactly as the directory wrote it: the
    // override is a correction ON TOP, not a rewrite of what AD said.
    expect(updated.birthday?.toISOString().slice(0, 10)).toBe('1990-01-01');
    expect(updated.birthdayOverride?.toISOString().slice(0, 10)).toBe('1992-05-12');
    expect(updated.birthdaySource).toBe('ADMIN');
  });

  it('WITHDRAWING A CORRECTION RESTORES THE DIRECTORY VALUE', async () => {
    const person = await makeUser();
    await prisma.user.update({
      where: { id: person.id },
      data: { birthday: new Date('1990-01-01T12:00:00Z') },
    });
    const admin = await makeUser({ roles: ['HR_ADMIN'] });

    await controller().updatePerson(person.id, { birthday: '1992-05-12' }, asPrincipal(admin.id), request);
    const restored = await controller().updatePerson(
      person.id,
      { birthday: null },
      asPrincipal(admin.id),
      request,
    );

    // "Undo my correction" and "this person has no birthday" are different
    // requests, and only the first is expressible.
    expect(restored.birthdayOverride).toBeNull();
    expect(restored.birthdaySource).toBe('DIRECTORY');
    expect(restored.birthday?.toISOString().slice(0, 10)).toBe('1990-01-01');
  });

  it('SURVIVES A DIRECTORY SYNC WRITING THE COLUMN UNDERNEATH IT', async () => {
    const person = await makeUser();
    const admin = await makeUser({ roles: ['HR_ADMIN'] });
    await controller().updatePerson(person.id, { birthday: '1992-05-12' }, asPrincipal(admin.id), request);

    // What the nightly sync does: writes `birthday`, never the override.
    await prisma.user.update({
      where: { id: person.id },
      data: { birthday: new Date('1975-11-30T12:00:00Z') },
    });

    const after = await controller().personDates(person.id);
    // The correction is undone at 02:00 the next morning if this ever regresses.
    expect(after.birthdayOverride?.toISOString().slice(0, 10)).toBe('1992-05-12');
  });

  it('A JOINING DATE CANNOT BE IN THE FUTURE', async () => {
    const person = await makeUser();
    const admin = await makeUser({ roles: ['HR_ADMIN'] });
    const nextYear = new Date(Date.now() + 400 * 86_400_000).toISOString().slice(0, 10);

    // Negative years of service makes the anniversary award and the prorated
    // first allowance nonsense — both of which pay real Kudos.
    await expect(
      controller().updatePerson(person.id, { joinedAt: nextYear }, asPrincipal(admin.id), request),
    ).rejects.toThrow(/future/i);
  });

  it('I CAN CORRECT MY OWN BIRTHDAY AND HIDE IT', async () => {
    const person = await makeUser();

    const updated = await controller().updateMine(
      { birthday: '1992-05-12', showBirthday: false },
      asPrincipal(person.id),
      request,
    );

    expect(updated.birthdayOverride?.toISOString().slice(0, 10)).toBe('1992-05-12');
    expect(updated.showBirthday).toBe(false);
  });

  it('THE SELF ENDPOINT HAS NO WAY TO SET A JOINING DATE', async () => {
    const person = await makeUser();
    await prisma.user.update({
      where: { id: person.id },
      data: { joinedAt: new Date('2023-04-16T06:30:00Z') },
    });

    // Not a runtime check — the shape simply does not carry it. Anniversary
    // awards pay Kudos by length of service; a self-settable joining date would
    // let anybody grant themselves a five-year bonus this afternoon.
    await controller().updateMine(
      { birthday: '1992-05-12', joinedAt: '2015-01-01' },
      asPrincipal(person.id),
      request,
    );

    const after = await controller().personDates(person.id);
    expect(after.joinedAtOverride).toBeNull();
    expect(after.joinedAt.toISOString().slice(0, 10)).toBe('2023-04-16');
  });

  it('RECORDS BOTH SIDES OF THE CHANGE', async () => {
    const person = await makeUser();
    const admin = await makeUser({ roles: ['HR_ADMIN'] });

    await controller().updatePerson(
      person.id,
      { joinedAt: '2019-03-01' },
      asPrincipal(admin.id),
      request,
    );

    const entry = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'people.dates.changed', entityId: person.id },
      orderBy: { createdAt: 'desc' },
    });
    expect(entry.actorId).toBe(admin.id);
    expect(JSON.stringify(entry.after)).toContain('2019-03-01');
  });
});
