import { describe, expect, it } from 'vitest';

import { PeopleController } from '../../src/directory/people.controller.js';
import { ProfilesService } from '../../src/profiles/profiles.service.js';
import type { AppConfigService } from '../../src/config/config.service.js';
import { CelebrationsService } from '../../src/celebrations/celebrations.service.js';
import { SettingsService } from '../../src/settings/settings.service.js';
import {
  countedRecognitions,
  creditedTo,
  earnedThisSeason,
} from '../../src/recognitions/earned-total.js';
import { fromJalali, toLeaderboardRange } from '@kudora/shared';
import { makePeriod, makeUser, prisma } from '../setup/db.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * Reported from production: a wallet reading 730 earned beside a "most
 * appreciated" row reading 620 for the same person.
 *
 * Two of the three causes were bugs. The board summed `amount` alone, leaving
 * out the tag multiplier's top-up that the WALLET is credited with — so
 * somebody thanked with a ×1.25 label counted the same as somebody thanked
 * without one. And it was headed "this season" while filtering no dates at all,
 * so it had been the all-time board since the first day.
 *
 * The third is not a bug and is asserted here so nobody "fixes" it: the two
 * figures measure different things and cannot be equal.
 */

const controller = (): PeopleController =>
  new PeopleController({ db: prisma } as unknown as PrismaService, { company: { timezone: 'Asia/Tehran' } } as unknown as AppConfigService);

let counter = 0;

async function tagged(multiplierBps: number): Promise<string> {
  const slug = `lb-${process.pid}-${++counter}`;
  const row = await prisma.tag.create({
    data: { slug, label: { en: slug, fa: slug }, icon: 'flag', color: '#F2A93B', multiplierBps },
    select: { id: true },
  });
  return row.id;
}

async function thank(opts: {
  sender: string;
  receiver: string;
  amount: number;
  bonusAmount?: number;
  forfeitedAmount?: number;
  createdAt?: Date;
  visibility?: 'PUBLIC' | 'PRIVATE';
}): Promise<void> {
  const forfeited = opts.forfeitedAmount ?? 0;
  await prisma.recognition.create({
    data: {
      senderId: opts.sender,
      receiverId: opts.receiver,
      amount: opts.amount,
      bonusAmount: opts.bonusAmount ?? 0,
      forfeitedAmount: forfeited,
      spendableAmount: opts.amount + (opts.bonusAmount ?? 0) - forfeited,
      message: 'Something specific and true about what they actually did here.',
      visibility: opts.visibility ?? 'PUBLIC',
      ...(opts.createdAt === undefined ? {} : { createdAt: opts.createdAt }),
    },
  });
}

const rowFor = async (id: string): Promise<{ earned: number; given: number } | undefined> => {
  const board = await controller().leaderboard();
  return board.find((entry) => entry.user.id === id);
};

describe('most appreciated', () => {
  it('COUNTS THE TAG MULTIPLIER, which the wallet is credited with', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();
    await tagged(12_500);
    // 100 face value, 25 from the company pool — the receiver got 125.
    await thank({ sender: sender.id, receiver: receiver.id, amount: 100, bonusAmount: 25 });

    expect((await rowFor(receiver.id))?.earned).toBe(125);
  });

  it('but does NOT credit the sender with a top-up they did not fund', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();
    await thank({ sender: sender.id, receiver: receiver.id, amount: 100, bonusAmount: 25 });

    // The company pool paid the 25. Ranking the sender for it would be ranking
    // them for generosity that was not theirs.
    expect((await rowFor(sender.id))?.given).toBe(100);
  });

  /**
   * The other half of the reported gap, and the one that came back.
   *
   * Adding the multiplier fixed a board reading LOWER than the wallet. Leaving the
   * pair cap out of the same sum makes it read HIGHER: the cap forfeits the excess
   * above what one colleague can make spendable in a season, `PAIR_CAP_FORFEIT`
   * takes it straight back out of the earned balance, and a board that counts it is
   * ranking coins nobody has.
   */
  it('SUBTRACTS what the pair cap forfeited, which the wallet never received', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();
    // 100 face value, 25 from the pool, 40 of the 125 above the cap.
    await thank({
      sender: sender.id,
      receiver: receiver.id,
      amount: 100,
      bonusAmount: 25,
      forfeitedAmount: 40,
    });

    expect((await rowFor(receiver.id))?.earned).toBe(85);
  });

  it('still credits the SENDER with the face value they funded', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();
    await thank({
      sender: sender.id,
      receiver: receiver.id,
      amount: 100,
      bonusAmount: 25,
      forfeitedAmount: 40,
    });

    // The forfeit is the receiver's ceiling, not a refund — the sender gave 100.
    expect((await rowFor(sender.id))?.given).toBe(100);
  });

  it('leaves out a recognition from before the season started', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();
    const now = new Date();
    await prisma.season.create({
      data: {
        name: `S-${process.pid}-${++counter}`,
        startsAt: new Date(now.getTime() - 24 * 3600_000),
        endsAt: new Date(now.getTime() + 24 * 3600_000),
        isActive: true,
      },
    });

    await thank({ sender: sender.id, receiver: receiver.id, amount: 60 });
    await thank({
      sender: sender.id,
      receiver: receiver.id,
      amount: 999,
      createdAt: new Date(now.getTime() - 90 * 24 * 3600_000),
    });

    // The heading says "this season" and now the query agrees with it.
    expect((await rowFor(receiver.id))?.earned).toBe(60);

    await prisma.season.updateMany({ where: { isActive: true }, data: { isActive: false } });
  });

  /**
   * INCLUDES private recognitions, which reverses what this query did for its
   * whole life and is a deliberate product decision rather than a fix.
   *
   * A private recognition pays — "private" is about who can read the story, not
   * about whether the coins are real. Leaving them out ranked people by how
   * public their colleagues chose to be and understated anyone whose team
   * writes quietly. The board shows totals and never messages or senders, so
   * what it can reveal is that somebody was appreciated, which is the thing it
   * exists to say.
   */
  it('counts a private recognition, because a private recognition still pays', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();
    await thank({ sender: sender.id, receiver: receiver.id, amount: 40 });
    await thank({ sender: sender.id, receiver: receiver.id, amount: 200, visibility: 'PRIVATE' });

    expect((await rowFor(receiver.id))?.earned).toBe(240);
  });

  it('and credits the sender of one, on the generous side too', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();
    await thank({ sender: sender.id, receiver: receiver.id, amount: 75, visibility: 'PRIVATE' });

    // Both sides or neither: a sender whose kindness is quiet is still generous,
    // and counting one direction and not the other would make the two boards
    // disagree about the same transaction.
    expect((await rowFor(sender.id))?.given).toBe(75);
  });
});

/**
 * The profile and the leaderboard measure the same thing the same way.
 *
 * They are the two numbers somebody naturally compares — "my profile says 730,
 * the board says 620" is how this whole thread started — so a difference between
 * them has to come from what they are FOR, not from how they were written.
 */
describe('the profile agrees with the board', () => {
  it('counts the multiplier and private recognitions on both', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();

    await thank({ sender: sender.id, receiver: receiver.id, amount: 100, bonusAmount: 25 });
    await thank({ sender: sender.id, receiver: receiver.id, amount: 40, visibility: 'PRIVATE' });

    const profiles = new ProfilesService(
      { db: prisma } as unknown as PrismaService,
      { company: { timezone: 'Asia/Tehran' } } as unknown as AppConfigService,
    );
    const profile = await profiles.profileOf(receiver.id, { userId: receiver.id, isAdmin: false });
    const row = await rowFor(receiver.id);

    expect(profile.earned).toBe(165);
    expect(row?.earned).toBe(165);
  });

  it('and neither credits the sender with the pool-funded top-up', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();
    await thank({ sender: sender.id, receiver: receiver.id, amount: 100, bonusAmount: 25 });

    const profiles = new ProfilesService(
      { db: prisma } as unknown as PrismaService,
      { company: { timezone: 'Asia/Tehran' } } as unknown as AppConfigService,
    );
    const profile = await profiles.profileOf(sender.id, { userId: sender.id, isAdmin: false });

    expect(profile.given).toBe(100);
    expect((await rowFor(sender.id))?.given).toBe(100);
  });
});

/**
 * The season bound is shared, so it has to hold on BOTH surfaces or the two
 * numbers somebody compares start disagreeing again.
 */
describe('the season bound applies to the profile too', () => {
  it('leaves an older recognition out of both figures', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();
    const now = new Date();
    await prisma.season.create({
      data: {
        name: `S-${process.pid}-${++counter}`,
        startsAt: new Date(now.getTime() - 24 * 3600_000),
        endsAt: new Date(now.getTime() + 24 * 3600_000),
        isActive: true,
      },
    });

    await thank({ sender: sender.id, receiver: receiver.id, amount: 60 });
    await thank({
      sender: sender.id,
      receiver: receiver.id,
      amount: 999,
      createdAt: new Date(now.getTime() - 90 * 24 * 3600_000),
    });

    const profiles = new ProfilesService(
      { db: prisma } as unknown as PrismaService,
      { company: { timezone: 'Asia/Tehran' } } as unknown as AppConfigService,
    );
    const profile = await profiles.profileOf(receiver.id, { userId: receiver.id, isAdmin: false });

    expect(profile.earned).toBe(60);
    expect((await rowFor(receiver.id))?.earned).toBe(60);

    await prisma.season.updateMany({ where: { isActive: true }, data: { isActive: false } });
  });
});

/**
 * A withdrawn recognition stops counting.
 *
 * `deletedAt` is how a moderator removes a message, and every other surface
 * respects it — the wall, the profile, even the daily send limits. The board was
 * the one query that carried no such filter, so a recognition taken down for
 * being inappropriate would have kept its coins on the "most appreciated" list.
 *
 * Nothing soft-deletes a recognition today, which is why nobody had seen it: the
 * bug was waiting for the first moderator to use the column it exists for.
 */
describe('a withdrawn recognition', () => {
  it('LEAVES THE BOARD, like it leaves every other surface', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();

    await thank({ sender: sender.id, receiver: receiver.id, amount: 50 });
    await thank({ sender: sender.id, receiver: receiver.id, amount: 400 });
    await prisma.recognition.updateMany({
      where: { receiverId: receiver.id, amount: 400 },
      data: { deletedAt: new Date() },
    });

    expect((await rowFor(receiver.id))?.earned).toBe(50);
  });

  it('leaves the sender’s generosity total too', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();

    await thank({ sender: sender.id, receiver: receiver.id, amount: 30 });
    await thank({ sender: sender.id, receiver: receiver.id, amount: 700 });
    await prisma.recognition.updateMany({
      where: { senderId: sender.id, amount: 700 },
      data: { deletedAt: new Date() },
    });

    // Both directions or neither, or the two boards disagree about one row.
    expect((await rowFor(sender.id))?.given).toBe(30);
  });

  it('and the profile agrees, as it already did', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();

    await thank({ sender: sender.id, receiver: receiver.id, amount: 20 });
    await thank({ sender: sender.id, receiver: receiver.id, amount: 900 });
    await prisma.recognition.updateMany({
      where: { receiverId: receiver.id, amount: 900 },
      data: { deletedAt: new Date() },
    });

    const profiles = new ProfilesService(
      { db: prisma } as unknown as PrismaService,
      { company: { timezone: 'Asia/Tehran' } } as unknown as AppConfigService,
    );
    const profile = await profiles.profileOf(receiver.id, { userId: receiver.id, isAdmin: false });

    expect(profile.earned).toBe(20);
    expect((await rowFor(receiver.id))?.earned).toBe(20);
  });
});

/**
 * The sidebar card, the third figure in the comparison.
 *
 * Reported again from production, with a screenshot: a balances card reading
 * 1,030ᵏ under the word EARNED beside a leaderboard row that said something
 * else. The card's number is `earnedBalance`, which is a SPENDABLE BALANCE — a
 * celebration grant adds to it without being a recognition, a redemption takes
 * from it, and the rollover carries it into next month. It cannot equal a
 * season's recognitions and it never could.
 *
 * So the card now carries both, and `earnedThisSeason` is the one that has to
 * match the board exactly. It is the same function the board calls.
 */
describe('the balances card agrees with the board', () => {
  it('is the SAME NUMBER as the row, multiplier, cap and private included', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();

    await thank({ sender: sender.id, receiver: receiver.id, amount: 100, bonusAmount: 25 });
    await thank({
      sender: sender.id,
      receiver: receiver.id,
      amount: 80,
      bonusAmount: 20,
      forfeitedAmount: 30,
      visibility: 'PRIVATE',
    });

    const card = await earnedThisSeason({ db: prisma } as unknown as PrismaService, receiver.id);

    expect(card).toBe(195);
    expect((await rowFor(receiver.id))?.earned).toBe(195);
  });

  it('drops a withdrawn recognition, as the board does', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();

    await thank({ sender: sender.id, receiver: receiver.id, amount: 45 });
    await thank({ sender: sender.id, receiver: receiver.id, amount: 600 });
    await prisma.recognition.updateMany({
      where: { receiverId: receiver.id, amount: 600 },
      data: { deletedAt: new Date() },
    });

    const card = await earnedThisSeason({ db: prisma } as unknown as PrismaService, receiver.id);
    expect(card).toBe(45);
    expect((await rowFor(receiver.id))?.earned).toBe(45);
  });

  /**
   * THE REPORTED GAP, as a test.
   *
   * A birthday gift is company money, not a colleague's appreciation. It belongs
   * in the balance and not on a board that ranks people by how their team values
   * them — ranking somebody for having a birthday is not a thing this product
   * should do. So the two figures MUST differ here, and the card shows both so
   * that the difference is visible instead of being reported as a bug.
   */
  it('and a celebration grant moves the WALLET without moving either', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();
    const period = await makePeriod({ status: 'OPEN' });
    await prisma.wallet.create({ data: { userId: receiver.id, periodId: period.id } });

    await thank({ sender: sender.id, receiver: receiver.id, amount: 70 });

    const celebrations = new CelebrationsService(
      { db: prisma } as unknown as PrismaService,
      new SettingsService({ db: prisma } as unknown as PrismaService),
      { company: { timezone: 'Asia/Tehran' } } as unknown as AppConfigService,
    );
    const outcome = await celebrations.grantOnce({
      userId: receiver.id,
      kind: 'BIRTHDAY',
      periodKey: `bday-${process.pid}-${++counter}`,
      amount: 100,
      yearsOfService: null,
      configSnapshot: { birthdayGrantAmount: 100 },
      reason: 'Birthday gift from the company',
    });
    expect(outcome.granted).toBe(true);

    const wallet = await prisma.wallet.findUniqueOrThrow({
      where: { userId_periodId: { userId: receiver.id, periodId: period.id } },
      select: { earnedBalance: true },
    });

    /*
     * The grant is in the balance and in NEITHER of the other two. `thank()`
     * writes a recognition row directly rather than going through the send
     * service, so the 70 was never credited to this wallet — which makes the
     * point sharper rather than weaker: the balance holds company money the
     * board will never rank, and that is the whole shape of the reported gap.
     */
    expect(wallet.earnedBalance).toBe(100);
    expect((await rowFor(receiver.id))?.earned).toBe(70);
    expect(await earnedThisSeason({ db: prisma } as unknown as PrismaService, receiver.id)).toBe(70);
  });
});

/**
 * Three windows, and the two calendar ones are SHAMSI.
 *
 * The board had one — the active season, or all time on a deployment that never
 * declared one, under a heading that said "this season" either way. Month and
 * year are the two people were actually asking for, and both have to be Jalali:
 * the allowance period is already a Jalali month and the rollover already opens
 * on the first of one, so a board that split the year in January would disagree
 * with every other period boundary in the product.
 *
 * `instant` is passed explicitly throughout. A test that asks for "this month"
 * and runs on the last day of Esfand is a test that fails once a year.
 */
describe('the leaderboard window', () => {
  const TZ = 'Asia/Tehran';
  const service = (): PrismaService => ({ db: prisma }) as unknown as PrismaService;

  /** 10 Mordad 1405 — mid-month and mid-year, so neither bound is a boundary case. */
  const MID_MORDAD = fromJalali({ year: 1405, month: 5, day: 10 });

  async function earnedIn(
    receiver: string,
    range: 'month' | 'year' | 'season',
  ): Promise<number> {
    const where = await countedRecognitions(service(), {
      range,
      timeZone: TZ,
      instant: MID_MORDAD,
    });
    const sum = await prisma.recognition.aggregate({
      where: { receiverId: receiver, ...where },
      _sum: { amount: true, bonusAmount: true, forfeitedAmount: true },
    });
    return creditedTo({
      amount: sum._sum.amount ?? 0,
      bonusAmount: sum._sum.bonusAmount ?? 0,
      forfeitedAmount: sum._sum.forfeitedAmount ?? 0,
    });
  }

  it('MONTH counts Mordad and not Tir, and YEAR counts both', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();

    await thank({
      sender: sender.id,
      receiver: receiver.id,
      amount: 40,
      createdAt: fromJalali({ year: 1405, month: 5, day: 2 }),
    });
    await thank({
      sender: sender.id,
      receiver: receiver.id,
      amount: 300,
      createdAt: fromJalali({ year: 1405, month: 4, day: 28 }),
    });

    expect(await earnedIn(receiver.id, 'month')).toBe(40);
    expect(await earnedIn(receiver.id, 'year')).toBe(340);
  });

  it('YEAR stops at Nowruz, not at 1 January', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();

    // 1 Farvardin 1405 is the first day of the year; 29 Esfand 1404 is the last
    // day of the previous one — and both fall inside the same Gregorian year.
    await thank({
      sender: sender.id,
      receiver: receiver.id,
      amount: 70,
      createdAt: fromJalali({ year: 1405, month: 1, day: 1 }),
    });
    await thank({
      sender: sender.id,
      receiver: receiver.id,
      amount: 900,
      createdAt: fromJalali({ year: 1404, month: 12, day: 29 }),
    });

    expect(await earnedIn(receiver.id, 'year')).toBe(70);
  });

  it('counts the LAST day of the month, which an off-by-one would drop', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();

    // Mordad has 31 days. A bound written as "< the 31st" loses a whole day of
    // recognitions, and only for the people thanked on it.
    await thank({
      sender: sender.id,
      receiver: receiver.id,
      amount: 55,
      createdAt: fromJalali({ year: 1405, month: 5, day: 31 }),
    });

    expect(await earnedIn(receiver.id, 'month')).toBe(55);
  });

  it('REFUSES a calendar window with no timezone rather than guessing one', async () => {
    // Silently Gregorian or silently UTC is a board a few hours out of step with
    // the allowance period, and nothing about the numbers would look wrong.
    await expect(countedRecognitions(service(), { range: 'month' })).rejects.toThrow(
      /timezone/i,
    );
  });

  it('still excludes a withdrawn recognition in every window', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();

    await thank({
      sender: sender.id,
      receiver: receiver.id,
      amount: 25,
      createdAt: fromJalali({ year: 1405, month: 5, day: 4 }),
    });
    await thank({
      sender: sender.id,
      receiver: receiver.id,
      amount: 800,
      createdAt: fromJalali({ year: 1405, month: 5, day: 5 }),
    });
    await prisma.recognition.updateMany({
      where: { receiverId: receiver.id, amount: 800 },
      data: { deletedAt: new Date() },
    });

    expect(await earnedIn(receiver.id, 'month')).toBe(25);
    expect(await earnedIn(receiver.id, 'year')).toBe(25);
  });

  it('an unrecognised range is the SEASON, not a 400', async () => {
    // A board is a read somebody arrives at from a link. A stale bookmark should
    // show the default board rather than an error page.
    expect(toLeaderboardRange('quarter')).toBe('season');
    expect(toLeaderboardRange(undefined)).toBe('season');
    expect(toLeaderboardRange('month')).toBe('month');
  });
});
