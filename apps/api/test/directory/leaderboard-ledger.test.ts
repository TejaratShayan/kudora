import { beforeEach, describe, expect, it } from 'vitest';

import type { LeaderboardRange } from '@kudora/shared';

import { ModerationService } from '../../src/moderation/moderation.service.js';
import { PeopleController } from '../../src/directory/people.controller.js';
import { RecognitionsService } from '../../src/recognitions/recognitions.service.js';
import { SettingsService } from '../../src/settings/settings.service.js';
import { countedRecognitions, earnedThisSeason } from '../../src/recognitions/earned-total.js';
import { makePeriod, makeSeason, makeUser, prisma } from '../setup/db.js';
import type { AppConfigService } from '../../src/config/config.service.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * The board, reconciled against the LEDGER — through the real send path.
 *
 * Every other leaderboard test writes `Recognition` rows by hand, which proves
 * the board adds up the columns it reads and nothing about whether those columns
 * say what the wallet was actually credited. The ledger is the source of truth
 * (append-only, `balanceAfter` absolute); the board is a projection of it. This
 * file sends real recognitions through `RecognitionsService.send` and requires
 * the projection to equal the truth, for every window:
 *
 *   earned = Σ RECEIVE + BONUS + PAIR_CAP_FORFEIT   (EARNED wallet)
 *   given  = −Σ SEND                                (GIVING wallet)
 *
 * Celebration grants, refunds and admin adjustments are deliberately NOT in
 * either sum — they are coins, not appreciation, and the board ranks the latter.
 */

const TZ = 'Asia/Tehran';
const MESSAGE = 'Stayed late to unblock the customer, and never mentioned it afterwards.';

const db = (): PrismaService => ({ db: prisma }) as unknown as PrismaService;
const config = (): AppConfigService =>
  ({ company: { timezone: TZ } }) as unknown as AppConfigService;

async function ledgerTruth(
  userId: string,
  range: LeaderboardRange,
): Promise<{ earned: number; given: number }> {
  // The window the board uses, reused for the ledger, so this compares the
  // arithmetic and the source rather than two different date bounds.
  const window = await countedRecognitions(db(), { range, timeZone: TZ });
  const createdAt = (window as { createdAt?: object }).createdAt;

  const [earned, given] = await Promise.all([
    prisma.ledgerEntry.aggregate({
      where: {
        userId,
        wallet: 'EARNED',
        type: { in: ['RECEIVE', 'BONUS', 'PAIR_CAP_FORFEIT'] },
        ...(createdAt === undefined ? {} : { createdAt }),
      },
      _sum: { delta: true },
    }),
    prisma.ledgerEntry.aggregate({
      where: {
        userId,
        wallet: 'GIVING',
        type: 'SEND',
        ...(createdAt === undefined ? {} : { createdAt }),
      },
      _sum: { delta: true },
    }),
  ]);
  // `0 -`, not unary minus: −0 is not +0 to `toEqual`, and nobody gave −0ᵏ.
  return { earned: earned._sum.delta ?? 0, given: 0 - (given._sum.delta ?? 0) };
}

async function boardRow(
  userId: string,
  range: LeaderboardRange,
): Promise<{ earned: number; given: number }> {
  const board = await new PeopleController(db(), config()).leaderboard(undefined, range);
  const row = board.find((entry) => entry.user.id === userId);
  return { earned: row?.earned ?? 0, given: row?.given ?? 0 };
}

describe('the board equals the ledger, through the real send path', () => {
  let service: RecognitionsService;
  let alice: { id: string };
  let bob: { id: string };
  let cara: { id: string };
  let boosted: string;
  let plain: string;

  beforeEach(async () => {
    const settings = new SettingsService(db());
    service = new RecognitionsService(db(), settings, new ModerationService(db(), settings), config());

    alice = await makeUser();
    bob = await makeUser();
    cara = await makeUser();

    const period = await makePeriod({ status: 'OPEN' });
    for (const person of [alice, bob, cara]) {
      await prisma.wallet.create({
        data: { userId: person.id, periodId: period.id, givingBalance: 1_000 },
      });
    }

    boosted = (
      await prisma.tag.create({
        data: {
          slug: `boost-${process.pid}-${Date.now()}`,
          label: { en: 'Boost', fa: 'بوست' },
          icon: 'flag',
          color: '#F2A93B',
          multiplierBps: 12_500,
        },
        select: { id: true },
      })
    ).id;
    plain = (
      await prisma.tag.create({
        data: {
          slug: `plain-${process.pid}-${Date.now()}`,
          label: { en: 'Plain', fa: 'ساده' },
          icon: 'flag',
          color: '#F2A93B',
        },
        select: { id: true },
      })
    ).id;
  });

  async function traffic(): Promise<void> {
    // A single send with a ×1.25 label, a BATCH to two people, a private one,
    // and traffic in the other direction — the shapes production actually has.
    await service.send(alice.id, { receiverIds: [bob.id], amount: 100, message: MESSAGE, tagIds: [boosted] });
    await service.send(alice.id, { receiverIds: [bob.id, cara.id], amount: 50, message: MESSAGE, tagIds: [plain] });
    await service.send(bob.id, {
      receiverIds: [alice.id],
      amount: 25,
      message: MESSAGE,
      tagIds: [plain],
      visibility: 'PRIVATE',
    });
    await service.send(cara.id, { receiverIds: [alice.id, bob.id], amount: 10, message: MESSAGE, tagIds: [boosted] });
  }

  for (const range of ['month', 'year', 'season'] as const) {
    it(`agrees on ${range.toUpperCase()}, for every person, both columns`, async () => {
      await traffic();

      for (const person of [alice, bob, cara]) {
        expect(await boardRow(person.id, range)).toEqual(await ledgerTruth(person.id, range));
      }
    });
  }

  it('agrees when the PAIR CAP bites, which is where the columns and ledger could part', async () => {
    // A live season, so the cap accumulates: 150ᵏ spendable per colleague.
    await makeSeason({
      startsAt: new Date(Date.now() - 86_400_000),
      endsAt: new Date(Date.now() + 86_400_000),
    });

    for (let i = 0; i < 3; i++) {
      await service.send(alice.id, { receiverIds: [bob.id], amount: 100, message: MESSAGE, tagIds: [boosted] });
    }

    // 3 × 125 credited, 150 spendable — the rest forfeited.
    const truth = await ledgerTruth(bob.id, 'year');
    expect(truth.earned).toBe(150);
    expect(await boardRow(bob.id, 'year')).toEqual(truth);
    expect(await boardRow(alice.id, 'year')).toEqual(await ledgerTruth(alice.id, 'year'));
  });
});

/**
 * Found in production on 1 Mehr 1405: 1,600ᵏ clawed back from twenty people in
 * two days, with no season defined.
 *
 * The cap is "this much spendable from one colleague PER SEASON", and the season
 * is what lets it accumulate. Without one it degraded into "cut every single
 * recognition above the cap" — a 50ᵏ cap under a 100ᵏ maximum halved every
 * 100ᵏ recognition from everybody, a colleague's first included, while a pair
 * already past the cap kept trading beneath it.
 */
describe('the per-colleague cap', () => {
  let service: RecognitionsService;
  let alice: { id: string };
  let bob: { id: string };
  let tag: string;

  beforeEach(async () => {
    await prisma.setting.upsert({
      where: { key: 'antiTrading.pairSpendableCapPerSeason' },
      create: { key: 'antiTrading.pairSpendableCapPerSeason', value: 50 },
      update: { value: 50 },
    });
    const settings = new SettingsService(db());
    service = new RecognitionsService(db(), settings, new ModerationService(db(), settings), config());

    alice = await makeUser();
    bob = await makeUser();
    const period = await makePeriod({ status: 'OPEN' });
    await prisma.wallet.create({ data: { userId: alice.id, periodId: period.id, givingBalance: 1_000 } });
    tag = (
      await prisma.tag.create({
        data: { slug: `cap-${process.pid}-${Date.now()}`, label: { en: 'Cap', fa: 'سقف' }, icon: 'flag', color: '#F2A93B' },
        select: { id: true },
      })
    ).id;
  });

  const send = (amount: number) =>
    service.send(alice.id, { receiverIds: [bob.id], amount, message: MESSAGE, tagIds: [tag] });

  it('TAKES NOTHING WHEN NO SEASON IS ACTIVE — there is nothing to count over', async () => {
    await send(100);

    const forfeits = await prisma.ledgerEntry.count({ where: { userId: bob.id, type: 'PAIR_CAP_FORFEIT' } });
    const row = await prisma.recognition.findFirstOrThrow({ where: { receiverId: bob.id } });

    expect(forfeits).toBe(0);
    expect(row.forfeitedAmount).toBe(0);
    expect((await ledgerTruth(bob.id, 'season')).earned).toBe(100);
  });

  it('ACCUMULATES within a season, so the second gift from the same colleague is capped too', async () => {
    await makeSeason({
      startsAt: new Date(Date.now() - 86_400_000),
      endsAt: new Date(Date.now() + 86_400_000),
    });

    await send(100); // 50 spendable, 50 forfeited
    await send(100); // headroom already used: all 100 forfeited

    const truth = await ledgerTruth(bob.id, 'year');
    expect(truth.earned).toBe(50);
    expect(await boardRow(bob.id, 'year')).toEqual(truth);
  });
});

/**
 * One source of truth: a correction posted to the ledger reaches every total.
 *
 * Refunding a forfeit is an ADMIN_ADJUST against the recognition it corrects.
 * A board summing the recognition's own columns would never have seen it; the
 * board, the profile and the balances card all read the ledger now.
 */
describe('a refund of a forfeit', () => {
  it('REACHES THE BOARD AND THE CARD, and lands in the recognition’s own month', async () => {
    const settings = new SettingsService(db());
    const service = new RecognitionsService(db(), settings, new ModerationService(db(), settings), config());
    await prisma.setting.upsert({
      where: { key: 'antiTrading.pairSpendableCapPerSeason' },
      create: { key: 'antiTrading.pairSpendableCapPerSeason', value: 50 },
      update: { value: 50 },
    });
    await makeSeason({ startsAt: new Date(Date.now() - 86_400_000), endsAt: new Date(Date.now() + 86_400_000) });

    const alice = await makeUser();
    const bob = await makeUser();
    const period = await makePeriod({ status: 'OPEN' });
    await prisma.wallet.create({ data: { userId: alice.id, periodId: period.id, givingBalance: 1_000 } });
    const tag = (
      await prisma.tag.create({
        data: { slug: `ref-${process.pid}-${Date.now()}`, label: { en: 'R', fa: 'ر' }, icon: 'flag', color: '#F2A93B' },
        select: { id: true },
      })
    ).id;
    await service.send(alice.id, { receiverIds: [bob.id], amount: 100, message: MESSAGE, tagIds: [tag] });
    expect((await boardRow(bob.id, 'month')).earned).toBe(50);

    const recognition = await prisma.recognition.findFirstOrThrow({ where: { receiverId: bob.id } });
    await prisma.ledgerEntry.create({
      data: {
        userId: bob.id,
        wallet: 'EARNED',
        type: 'ADMIN_ADJUST',
        delta: 50,
        balanceAfter: 100,
        refType: 'Recognition',
        refId: recognition.id,
        periodId: period.id,
        reason: 'Refund of a pair-cap forfeit',
      },
    });

    expect((await boardRow(bob.id, 'month')).earned).toBe(100);
    expect(await earnedThisSeason(db(), bob.id)).toBe(100);
  });

  it('but an adjustment that is NOT about a recognition never reaches the board', async () => {
    const bob = await makeUser();
    await prisma.ledgerEntry.create({
      data: { userId: bob.id, wallet: 'EARNED', type: 'ADMIN_ADJUST', delta: 500, balanceAfter: 500, reason: 'Manual top-up' },
    });
    // Coins, but not appreciation: the board ranks the latter.
    expect((await boardRow(bob.id, 'season')).earned).toBe(0);
  });
});
