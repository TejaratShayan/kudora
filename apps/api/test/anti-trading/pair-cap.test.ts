import { ANTI_TRADING_DEFAULTS, applyMultiplier, applyPairCap } from '@kudora/shared';
import { beforeEach, describe, expect, it } from 'vitest';

import { LedgerBook, makePeriod, makeSeason, makeUser, prisma } from '../setup/db.js';
import { sendReceiveTotals, walletDrift } from '../setup/reconcile.js';

/**
 * Invariant 5: the anti-trading pair cap — the product's most important rule.
 *
 * Only the first N Kudos received from any ONE colleague per season become
 * spendable. The recognition still posts at face value and still appears on the
 * feed; `PAIR_CAP_FORFEIT` claws back the excess, so the ledger still reconciles
 * exactly and every forfeit is auditable.
 *
 * The single test that matters most is "a reciprocal trading pair gains nothing".
 * Everything else here exists to make sure that one is not passing by accident.
 */
describe('the pair cap removes the payoff from trading Kudos', () => {
  const CAP = ANTI_TRADING_DEFAULTS.pairSpendableCapPerSeason; // 150

  let seasonId: string;
  let periodId: string;
  let book: LedgerBook;

  beforeEach(async () => {
    seasonId = (await makeSeason()).id;
    periodId = (await makePeriod({ year: 2026, month: 8, status: 'OPEN' })).id;
    book = new LedgerBook();

    // The cap is a runtime Setting, not a constant — the admin panel is
    // authoritative. Tests read it from the same place the service must.
    await prisma.setting.create({
      data: { key: 'antiTrading.pairSpendableCapPerSeason', value: CAP as never },
    });
  });

  async function configuredCap(): Promise<number> {
    const row = await prisma.setting.findUnique({
      where: { key: 'antiTrading.pairSpendableCapPerSeason' },
    });
    return Number(row?.value ?? 0);
  }

  /**
   * One recognition, posted the way the service layer must. This is the reference
   * implementation the API is expected to match: RECEIVE at face value, BONUS from
   * the company pool, PAIR_CAP_FORFEIT for the excess, and PairCredit updated in
   * the same breath.
   */
  async function recognise(o: {
    from: string;
    to: string;
    amount: number;
    bps?: number;
    at?: Date;
  }): Promise<{ spendable: number; forfeited: number; recognitionId: string }> {
    const bps = o.bps ?? 10000;
    const cap = await configuredCap();
    const credited = applyMultiplier(o.amount, bps);
    const bonus = credited - o.amount;
    const faceValue = credited;

    const existing = await prisma.pairCredit.findUnique({
      where: { receiverId_senderId_seasonId: { receiverId: o.to, senderId: o.from, seasonId } },
    });
    const { spendable, forfeited } = applyPairCap({
      faceValue,
      alreadySpendable: existing?.spendableTotal ?? 0,
      cap,
    });

    const rec = await prisma.recognition.create({
      data: {
        senderId: o.from,
        receiverId: o.to,
        amount: o.amount,
        bonusAmount: bonus,
        multiplierBps: bps,
        message: 'Covered my shift when my kid was sick. Did not make me ask twice.',
        spendableAmount: spendable,
        forfeitedAmount: forfeited,
        ...(o.at ? { createdAt: o.at } : {}),
      },
    });

    const ref = { refType: 'Recognition', refId: rec.id };
    await book.post({ userId: o.from, wallet: 'GIVING', type: 'SEND', delta: -o.amount, ...ref, periodId });
    await book.post({ userId: o.to, wallet: 'EARNED', type: 'RECEIVE', delta: o.amount, ...ref, periodId });
    if (bonus > 0) {
      await book.post({ userId: o.to, wallet: 'EARNED', type: 'BONUS', delta: bonus, ...ref, periodId });
    }
    if (forfeited > 0) {
      await book.post({
        userId: o.to,
        wallet: 'EARNED',
        type: 'PAIR_CAP_FORFEIT',
        delta: -forfeited,
        ...ref,
        periodId,
      });
    }

    await prisma.pairCredit.upsert({
      where: { receiverId_senderId_seasonId: { receiverId: o.to, senderId: o.from, seasonId } },
      create: {
        receiverId: o.to,
        senderId: o.from,
        seasonId,
        receivedTotal: faceValue,
        spendableTotal: spendable,
        forfeitedTotal: forfeited,
        recognitionCount: 1,
      },
      update: {
        receivedTotal: { increment: faceValue },
        spendableTotal: { increment: spendable },
        forfeitedTotal: { increment: forfeited },
        recognitionCount: { increment: 1 },
      },
    });

    return { spendable, forfeited, recognitionId: rec.id };
  }

  async function grant(userId: string, amount = 500): Promise<void> {
    await book.post({
      userId,
      wallet: 'GIVING',
      type: 'MONTHLY_GRANT',
      delta: amount,
      refType: 'AllowancePeriod',
      refId: periodId,
      periodId,
    });
  }

  it('leaves a reciprocal pair no better off after swapping 100ᵏ four times each', async () => {
    const a = await makeUser({ displayName: 'Trader A' });
    const b = await makeUser({ displayName: 'Trader B' });
    await grant(a.id);
    await grant(b.id);

    // 800ᵏ of allowance burned between them across one season.
    for (let i = 0; i < 4; i++) {
      await recognise({ from: a.id, to: b.id, amount: 100 });
      await recognise({ from: b.id, to: a.id, amount: 100 });
    }

    await book.snapshotWallet(a.id, periodId);
    await book.snapshotWallet(b.id, periodId);

    const wallets = await prisma.wallet.findMany({
      where: { periodId },
      select: { userId: true, earnedBalance: true },
      orderBy: { userId: 'asc' },
    });

    // The payoff is exactly the cap and not one Kudo more, for either of them.
    for (const wallet of wallets) {
      expect(wallet.earnedBalance).toBe(CAP);
    }
    expect(wallets).toHaveLength(2);

    // 400ᵏ each was sent; 150ᵏ each became spendable; 250ᵏ each evaporated.
    const forfeits = await prisma.ledgerEntry.aggregate({
      _sum: { delta: true },
      where: { type: 'PAIR_CAP_FORFEIT' },
    });
    expect(-(forfeits._sum.delta ?? 0)).toBe(2 * (400 - CAP));
  });

  it('still balances SEND against RECEIVE even though most of it was clawed back', async () => {
    const a = await makeUser();
    const b = await makeUser();
    await grant(a.id);
    await grant(b.id);
    for (let i = 0; i < 4; i++) {
      await recognise({ from: a.id, to: b.id, amount: 100 });
      await recognise({ from: b.id, to: a.id, amount: 100 });
    }

    const { sent, received } = await sendReceiveTotals();
    expect(sent).toBe(800);
    expect(received).toBe(800);
  });

  it('leaves no wallet drift once the forfeits are posted', async () => {
    const a = await makeUser();
    const b = await makeUser();
    await grant(a.id);
    await grant(b.id);
    for (let i = 0; i < 4; i++) {
      await recognise({ from: a.id, to: b.id, amount: 100 });
      await recognise({ from: b.id, to: a.id, amount: 100 });
    }
    await book.snapshotWallet(a.id, periodId);
    await book.snapshotWallet(b.id, periodId);

    expect(await walletDrift()).toEqual([]);
  });

  it('never lets PairCredit.spendableTotal exceed the configured cap', async () => {
    const a = await makeUser();
    const b = await makeUser();
    const c = await makeUser();
    await grant(a.id);
    await grant(b.id);
    await grant(c.id);

    for (let i = 0; i < 4; i++) await recognise({ from: a.id, to: b.id, amount: 100 });
    for (let i = 0; i < 3; i++) await recognise({ from: c.id, to: b.id, amount: 50 });
    await recognise({ from: b.id, to: a.id, amount: 25 });

    const over = await prisma.pairCredit.findMany({ where: { spendableTotal: { gt: CAP } } });
    expect(over).toEqual([]);

    const rows = await prisma.pairCredit.findMany();
    for (const row of rows) {
      // Nothing vanishes unaccounted for, at the pair level too.
      expect(row.spendableTotal + row.forfeitedTotal).toBe(row.receivedTotal);
    }
  });

  it('matches every Kudo of Recognition.forfeitedAmount against a PAIR_CAP_FORFEIT entry', async () => {
    const a = await makeUser();
    const b = await makeUser();
    await grant(a.id);
    await grant(b.id);
    for (let i = 0; i < 5; i++) await recognise({ from: a.id, to: b.id, amount: 50, bps: 12500 });

    const rec = await prisma.recognition.aggregate({ _sum: { forfeitedAmount: true } });
    const led = await prisma.ledgerEntry.aggregate({
      _sum: { delta: true },
      where: { type: 'PAIR_CAP_FORFEIT' },
    });
    const fromRecognitions = rec._sum.forfeitedAmount ?? 0;
    const fromLedger = -(led._sum.delta ?? 0);

    expect(fromRecognitions).toBeGreaterThan(0);
    expect(fromRecognitions).toBe(fromLedger);

    // And per recognition, not just in aggregate — an aggregate match can hide two
    // errors that cancel out.
    const perRecognition = await prisma.$queryRawUnsafe<
      { id: string; forfeitedAmount: number; ledger: bigint | null }[]
    >(`
      SELECT r.id, r."forfeitedAmount",
             COALESCE(-sum(l.delta), 0) AS ledger
      FROM "Recognition" r
      LEFT JOIN "LedgerEntry" l
        ON l."refType" = 'Recognition' AND l."refId" = r.id::text
       AND l.type = 'PAIR_CAP_FORFEIT'
      GROUP BY r.id, r."forfeitedAmount"
    `);
    for (const row of perRecognition) {
      expect(Number(row.ledger)).toBe(row.forfeitedAmount);
    }
  });

  it('agrees with PairCredit about how much was forfeited', async () => {
    const a = await makeUser();
    const b = await makeUser();
    await grant(a.id);
    await grant(b.id);
    for (let i = 0; i < 4; i++) await recognise({ from: a.id, to: b.id, amount: 100 });

    const pair = await prisma.pairCredit.findUniqueOrThrow({
      where: { receiverId_senderId_seasonId: { receiverId: b.id, senderId: a.id, seasonId } },
    });
    expect(pair.receivedTotal).toBe(400);
    expect(pair.spendableTotal).toBe(CAP);
    expect(pair.forfeitedTotal).toBe(400 - CAP);
    expect(pair.recognitionCount).toBe(4);
  });

  it('caps per colleague, so a third person’s thanks is unaffected', async () => {
    const a = await makeUser();
    const b = await makeUser();
    const c = await makeUser();
    await grant(a.id);
    await grant(c.id);

    for (let i = 0; i < 4; i++) await recognise({ from: a.id, to: b.id, amount: 100 }); // exhausts A→B
    const fromC = await recognise({ from: c.id, to: b.id, amount: 100 });

    expect(fromC).toMatchObject({ spendable: 100, forfeited: 0 });
    await book.snapshotWallet(b.id, periodId);
    const wallet = await prisma.wallet.findFirstOrThrow({ where: { userId: b.id, periodId } });
    expect(wallet.earnedBalance).toBe(CAP + 100);
  });

  it('caps per direction, so being thanked back does not consume your own cap', async () => {
    // Directional by design: capping a pair jointly would let one genuine heavy
    // relationship block the other direction unfairly.
    const a = await makeUser();
    const b = await makeUser();
    await grant(a.id);
    await grant(b.id);

    for (let i = 0; i < 4; i++) await recognise({ from: a.id, to: b.id, amount: 100 }); // A→B exhausted
    const backwards = await recognise({ from: b.id, to: a.id, amount: 100 });

    expect(backwards).toMatchObject({ spendable: 100, forfeited: 0 });

    const rows = await prisma.pairCredit.findMany({ orderBy: { receivedTotal: 'desc' } });
    expect(rows).toHaveLength(2);
    expect(rows[0]?.spendableTotal).toBe(CAP);
    expect(rows[1]?.spendableTotal).toBe(100);
  });

  it('caps per season, so a new season restores the headroom', async () => {
    const a = await makeUser();
    const b = await makeUser();
    await grant(a.id, 1000);
    for (let i = 0; i < 4; i++) await recognise({ from: a.id, to: b.id, amount: 100 });

    // Next quarter is a different PairCredit row entirely.
    const nextSeason = await makeSeason({
      name: 'Q4 2026',
      startsAt: new Date('2026-10-01T00:00:00Z'),
      endsAt: new Date('2026-12-31T23:59:59Z'),
      isActive: false,
    });
    seasonId = nextSeason.id;

    const fresh = await recognise({ from: a.id, to: b.id, amount: 100 });
    expect(fresh).toMatchObject({ spendable: 100, forfeited: 0 });
  });

  it('counts the multiplier bonus towards the cap, or a hot tag would reopen the loophole', async () => {
    // A ×1.25 tag credits 125ᵏ for a 100ᵏ send. If only the face value counted,
    // traders would simply always pick the multiplied tag.
    const a = await makeUser();
    const b = await makeUser();
    await grant(a.id);

    const first = await recognise({ from: a.id, to: b.id, amount: 100, bps: 12500 });
    expect(first).toMatchObject({ spendable: 125, forfeited: 0 });

    const second = await recognise({ from: a.id, to: b.id, amount: 100, bps: 12500 });
    expect(second).toMatchObject({ spendable: 25, forfeited: 100 });

    const pair = await prisma.pairCredit.findUniqueOrThrow({
      where: { receiverId_senderId_seasonId: { receiverId: b.id, senderId: a.id, seasonId } },
    });
    expect(pair.spendableTotal).toBe(CAP);
  });

  it('still posts the recognition in full to the feed after the cap bites', async () => {
    // The social act is untouched; only the wallet is limited.
    const a = await makeUser();
    const b = await makeUser();
    await grant(a.id);
    for (let i = 0; i < 4; i++) await recognise({ from: a.id, to: b.id, amount: 100 });

    const feed = await prisma.recognition.findMany({ orderBy: { createdAt: 'asc' } });
    expect(feed).toHaveLength(4);
    expect(feed.map((r) => r.amount)).toEqual([100, 100, 100, 100]);
    expect(feed.at(-1)?.spendableAmount).toBe(0);
    expect(feed.at(-1)?.forfeitedAmount).toBe(100);
  });

  it('lets an admin disable the cap by setting it to 0, without blocking all credit', async () => {
    await prisma.setting.update({
      where: { key: 'antiTrading.pairSpendableCapPerSeason' },
      data: { value: 0 as never },
    });

    const a = await makeUser();
    const b = await makeUser();
    await grant(a.id, 1000);
    for (let i = 0; i < 5; i++) await recognise({ from: a.id, to: b.id, amount: 100 });

    const pair = await prisma.pairCredit.findUniqueOrThrow({
      where: { receiverId_senderId_seasonId: { receiverId: b.id, senderId: a.id, seasonId } },
    });
    expect(pair.spendableTotal).toBe(500);
    expect(pair.forfeitedTotal).toBe(0);
    expect(await prisma.ledgerEntry.count({ where: { type: 'PAIR_CAP_FORFEIT' } })).toBe(0);
  });

  it('rejects PairCredit totals that do not account for what was received', async () => {
    // This gap is now CLOSED (migration 20260808140000). It was previously pinned
    // here as a KNOWN GAP: Postgres accepted spendableTotal 99999 / forfeitedTotal
    // -50 against receivedTotal 100, silently corrupting the anti-trading cap that
    // the entire no-trading guarantee rests on.
    //
    // The cap VALUE still cannot be a CHECK — it is a runtime, admin-editable
    // Setting, so a row valid today could be invalid after an admin lowers it. But
    // the arithmetic identity can be, and now is: every Kudo received from a
    // colleague is either spendable or forfeited. Nothing vanishes, nothing is
    // conjured.
    const a = await makeUser();
    const b = await makeUser();
    await expect(
      prisma.pairCredit.create({
        data: {
          receiverId: b.id,
          senderId: a.id,
          seasonId,
          receivedTotal: 100,
          spendableTotal: 99_999,
          forfeitedTotal: -50,
          recognitionCount: 1,
        },
      }),
    ).rejects.toThrow(/PairCredit_(splits_account_for_receipts|totals_non_negative)/);
  });

  it('accepts a PairCredit row whose splits do account for receipts', async () => {
    const a = await makeUser();
    const b = await makeUser();
    await expect(
      prisma.pairCredit.create({
        data: {
          receiverId: b.id,
          senderId: a.id,
          seasonId,
          receivedTotal: 200,
          spendableTotal: 150, // the cap
          forfeitedTotal: 50, // the remainder
          recognitionCount: 2,
        },
      }),
    ).resolves.toBeTruthy();
  });
});
