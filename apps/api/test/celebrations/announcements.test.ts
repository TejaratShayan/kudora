import { beforeEach, describe, expect, it } from 'vitest';

import { CelebrationsService } from '../../src/celebrations/celebrations.service.js';
import { SettingsService } from '../../src/settings/settings.service.js';
import { makeUser, prisma } from '../setup/db.js';
import type { AppConfigService } from '../../src/config/config.service.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * Feature 8 — what the wall is allowed to say.
 *
 * The grant tests next door prove nobody is paid twice. These prove the opposite
 * direction: that being paid does not imply being announced. The two decisions come
 * apart in exactly one place — `showBirthday` — and it is the kind of rule that is
 * quietly correct until somebody adds a second query.
 */

const TZ = 'Asia/Tehran';

function service(): CelebrationsService {
  const prismaService = { db: prisma } as unknown as PrismaService;
  return new CelebrationsService(
    prismaService,
    new SettingsService(prismaService),
    { company: { timezone: TZ } } as unknown as AppConfigService,
  );
}

/** A date whose Tehran calendar day is unambiguous — midday UTC is +03:30 the same day. */
const AT = new Date('2026-08-08T09:00:00Z');

const born = (month: number, day: number): Date => new Date(Date.UTC(1990, month - 1, day));

describe('who appears in the celebrations feed', () => {
  let celebrations: CelebrationsService;

  beforeEach(() => {
    celebrations = service();
  });

  it("lists someone whose birthday is today", async () => {
    const user = await makeUser();
    await prisma.user.update({ where: { id: user.id }, data: { birthday: born(8, 8) } });

    const [today] = await celebrations.upcomingFrom(AT, 1);
    expect(today?.birthdays.map((b) => b.userId)).toEqual([user.id]);
  });

  it('OMITS SOMEONE WHO TURNED THEIR BIRTHDAY OFF', async () => {
    const user = await makeUser();
    await prisma.user.update({
      where: { id: user.id },
      data: { birthday: born(8, 8), showBirthday: false },
    });

    const [today] = await celebrations.upcomingFrom(AT, 1);
    expect(today?.birthdays).toEqual([]);
  });

  it('still pays the grant to someone who opted out of the announcement', async () => {
    // The opt-out is about not being announced. Withholding the gift too would be a
    // penalty for a privacy preference, and nobody asked for that.
    const user = await makeUser();
    await prisma.user.update({
      where: { id: user.id },
      data: { birthday: born(8, 8), showBirthday: false },
    });

    const { birthdays } = await celebrations.findCelebrantsOn(AT);
    expect(birthdays.map((b) => b.userId)).toEqual([user.id]);
    expect(birthdays[0]?.showBirthday).toBe(false);
  });

  it('does not let an anniversary be opted out of — it is a work fact', async () => {
    const user = await makeUser();
    await prisma.user.update({
      where: { id: user.id },
      data: { joinedAt: new Date('2021-08-08T00:00:00Z'), showBirthday: false },
    });

    const [today] = await celebrations.upcomingFrom(AT, 1);
    expect(today?.anniversaries).toEqual([{ userId: user.id, years: 5 }]);
  });

  it('EXCLUDES SERVICE ACCOUNTS, which are not people', async () => {
    // A shared café counter device does not have a work anniversary, and paying it a
    // grant mints real Kudos for a login. Excluded from the announcement AND from
    // `findCelebrantsOn`, so the wall and the grant job cannot disagree.
    const robot = await makeUser();
    await prisma.user.update({
      where: { id: robot.id },
      data: {
        birthday: born(8, 8),
        joinedAt: new Date('2021-08-08T00:00:00Z'),
        isServiceAccount: true,
        hideFromLeaderboard: true,
      },
    });

    const [today] = await celebrations.upcomingFrom(AT, 1);
    expect(today?.birthdays).toEqual([]);
    expect(today?.anniversaries).toEqual([]);

    const { birthdays, anniversaries } = await celebrations.findCelebrantsOn(AT);
    expect(birthdays).toEqual([]);
    expect(anniversaries).toEqual([]);
  });

  it('excludes a deactivated colleague', async () => {
    const leaver = await makeUser();
    await prisma.user.update({
      where: { id: leaver.id },
      data: { birthday: born(8, 8), isActive: false },
    });

    const [today] = await celebrations.upcomingFrom(AT, 1);
    expect(today?.birthdays).toEqual([]);
  });

  it("honours an admin's correction over the directory value", async () => {
    // The whole point of the override columns: a corrected birthday must not be
    // undone by the sync at 02:00, and must take effect immediately here.
    const user = await makeUser();
    await prisma.user.update({
      where: { id: user.id },
      data: { birthday: born(3, 14), birthdayOverride: born(8, 8), birthdaySource: 'ADMIN' },
    });

    const [today] = await celebrations.upcomingFrom(AT, 1);
    expect(today?.birthdays.map((b) => b.userId)).toEqual([user.id]);
  });
});

describe('the upcoming window', () => {
  let celebrations: CelebrationsService;

  beforeEach(() => {
    celebrations = service();
  });

  it('returns one entry per day, in order, starting with today', async () => {
    const days = await celebrations.upcomingFrom(AT, 4);
    expect(days.map((d) => d.date)).toEqual([
      '2026-08-08',
      '2026-08-09',
      '2026-08-10',
      '2026-08-11',
    ]);
  });

  it('finds a birthday later in the window, not only today', async () => {
    const user = await makeUser();
    await prisma.user.update({ where: { id: user.id }, data: { birthday: born(8, 11) } });

    const days = await celebrations.upcomingFrom(AT, 5);
    expect(days.find((d) => d.date === '2026-08-11')?.birthdays.map((b) => b.userId)).toEqual([
      user.id,
    ]);
    expect(days[0]?.birthdays).toEqual([]);
  });

  it('crosses a month boundary without inventing a 32nd of August', async () => {
    const user = await makeUser();
    await prisma.user.update({ where: { id: user.id }, data: { birthday: born(9, 1) } });

    const days = await celebrations.upcomingFrom(new Date('2026-08-30T09:00:00Z'), 4);
    expect(days.map((d) => d.date)).toEqual([
      '2026-08-30',
      '2026-08-31',
      '2026-09-01',
      '2026-09-02',
    ]);
    expect(days[2]?.birthdays.map((b) => b.userId)).toEqual([user.id]);
  });

  it('reports the years of service on an anniversary, not just the fact of one', async () => {
    const user = await makeUser();
    await prisma.user.update({
      where: { id: user.id },
      data: { joinedAt: new Date('2016-08-10T00:00:00Z') },
    });

    const days = await celebrations.upcomingFrom(AT, 5);
    expect(days.find((d) => d.date === '2026-08-10')?.anniversaries).toEqual([
      { userId: user.id, years: 10 },
    ]);
  });

  it('does not count the day somebody joined as an anniversary', async () => {
    // Year zero is a start date, not an anniversary, and announcing "0 years" to
    // someone on their first morning would be a strange welcome.
    const joiner = await makeUser();
    await prisma.user.update({
      where: { id: joiner.id },
      data: { joinedAt: new Date('2026-08-08T00:00:00Z') },
    });

    const [today] = await celebrations.upcomingFrom(AT, 1);
    expect(today?.anniversaries).toEqual([]);
  });
});
