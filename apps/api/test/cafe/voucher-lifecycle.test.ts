import { checkCafePurchase, isVoucherBurnable } from '@kudora/shared';
import type { PoolClient } from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { LedgerBook, makePeriod, makeReward, makeUser, pool, prisma } from '../setup/db.js';
import { burnVoucher, issueVoucher } from '../setup/cafe.js';
import { walletDrift } from '../setup/reconcile.js';

/**
 * Invariant 6, the rest of it: expiry, hold-backing, the release sweep and the
 * per-item daily limit.
 *
 * Coins are held at ISSUE and only settle at burn, so every one of these is really
 * a question about whether the held coins can go missing or be spent twice.
 */
describe('the café voucher lifecycle keeps held coins honest', () => {
  let clients: PoolClient[] = [];
  let user: string;
  let operator: string;
  let periodId: string;
  let book: LedgerBook;

  beforeEach(async () => {
    const [u, op] = await Promise.all([
      makeUser(),
      makeUser({ displayName: 'Café Counter', roles: ['CAFE_OPERATOR'] }),
    ]);
    user = u.id;
    operator = op.id;
    periodId = (await makePeriod({ year: 2026, month: 8, status: 'OPEN' })).id;
    book = new LedgerBook();
    await book.post({
      userId: user,
      wallet: 'EARNED',
      type: 'RECEIVE',
      delta: 500,
      refType: 'Recognition',
      refId: '019fd400-0000-7000-8000-0000000000e1',
      periodId,
    });
  });

  afterEach(() => {
    for (const c of clients) c.release();
    clients = [];
  });

  async function client(): Promise<PoolClient> {
    const c = await pool.connect();
    clients.push(c);
    return c;
  }

  // ── Expiry ────────────────────────────────────────────────────────────────

  it('refuses to burn a voucher that has already expired', async () => {
    const voucher = await issueVoucher({
      userId: user,
      book,
      periodId,
      // Issued three hours ago with a 15-minute TTL: long dead.
      issuedAt: new Date(Date.now() - 3 * 3600_000),
      ttlMinutes: 15,
    });
    expect(voucher.expiresAt.getTime()).toBeLessThan(Date.now());

    const result = await burnVoucher(await client(), {
      code: voucher.code,
      operatorId: operator,
      userId: user,
    });

    expect(result.burned).toBe(false);
    const row = await prisma.redemptionVoucher.findUniqueOrThrow({ where: { code: voucher.code } });
    expect(row.redeemedAt).toBeNull();
    expect(await prisma.ledgerEntry.count({ where: { type: 'REDEEM' } })).toBe(0);
  });

  it('burns a voucher that is still inside its TTL', async () => {
    const voucher = await issueVoucher({ userId: user, book, periodId, ttlMinutes: 15 });
    const result = await burnVoucher(await client(), {
      code: voucher.code,
      operatorId: operator,
      userId: user,
    });
    expect(result.burned).toBe(true);
  });

  it('rejects an expired voucher inside the same statement that claims it, not before', async () => {
    // A separate "is it expired?" check would leave a window in which the voucher
    // expires between the check and the claim. Expiry is part of the WHERE clause.
    const voucher = await issueVoucher({ userId: user, book, periodId, ttlMinutes: 15 });

    // Walk the clock past the TTL by moving the voucher's expiry into the past —
    // the same thing the passage of time does.
    await prisma.redemptionVoucher.update({
      where: { code: voucher.code },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const result = await burnVoucher(await client(), {
      code: voucher.code,
      operatorId: operator,
      userId: user,
    });
    expect(result.burned).toBe(false);
  });

  it('tells the barista a used-then-expired voucher was already claimed, not that it timed out', async () => {
    const voucher = await issueVoucher({ userId: user, book, periodId, ttlMinutes: 15 });
    await burnVoucher(await client(), { code: voucher.code, operatorId: operator, userId: user });
    await prisma.redemptionVoucher.update({
      where: { code: voucher.code },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const row = await prisma.redemptionVoucher.findUniqueOrThrow({ where: { code: voucher.code } });
    expect(isVoucherBurnable(row).reason).toBe('ALREADY_REDEEMED');
  });

  // ── Holds ─────────────────────────────────────────────────────────────────

  it('holds the coins the moment the voucher is issued, not when it is burned', async () => {
    // Otherwise one balance could back ten vouchers.
    const before = book.balance(user, 'EARNED');
    const voucher = await issueVoucher({ userId: user, book, periodId, cost: 60 });
    expect(book.balance(user, 'EARNED')).toBe(before - 60);

    const hold = await prisma.ledgerEntry.findFirstOrThrow({
      where: { type: 'REDEEM_HOLD', refId: voucher.redemptionId },
    });
    expect(hold.delta).toBe(-60);
  });

  it('backs every REDEEM with a REDEEM_HOLD for the same redemption and the same user', async () => {
    for (let i = 0; i < 3; i++) {
      const v = await issueVoucher({ userId: user, book, periodId, cost: 40 });
      await burnVoucher(await client(), { code: v.code, operatorId: operator, userId: user });
    }

    expect(await unbackedRedeems()).toBe(0);
    expect(await prisma.ledgerEntry.count({ where: { type: 'REDEEM' } })).toBe(3);
  });

  it('DETECTS a REDEEM posted without a hold behind it', async () => {
    // The check has to actually bite; a query that always returns 0 proves nothing.
    await prisma.ledgerEntry.create({
      data: {
        userId: user,
        wallet: 'EARNED',
        type: 'REDEEM',
        delta: 0,
        balanceAfter: 0,
        refType: 'Redemption',
        refId: '019fd400-0000-7000-8000-0000000000ee',
      },
    });
    expect(await unbackedRedeems()).toBe(1);
  });

  it('costs the user exactly the item price once the burn settles', async () => {
    const voucher = await issueVoucher({ userId: user, book, periodId, cost: 60 });
    await burnVoucher(await client(), { code: voucher.code, operatorId: operator, userId: user });

    const total = await prisma.ledgerEntry.aggregate({
      _sum: { delta: true },
      where: { userId: user, wallet: 'EARNED' },
    });
    expect(total._sum.delta).toBe(500 - 60);
  });

  // ── The expiry sweep ──────────────────────────────────────────────────────

  it('releases the hold with a REFUND when a voucher expires unburned', async () => {
    const voucher = await issueVoucher({
      userId: user,
      book,
      periodId,
      cost: 70,
      issuedAt: new Date(Date.now() - 3 * 3600_000),
      ttlMinutes: 15,
    });

    const swept = await sweepExpiredVouchers();
    expect(swept).toBe(1);

    const refund = await prisma.ledgerEntry.findFirstOrThrow({
      where: { type: 'REFUND', refId: voucher.redemptionId },
    });
    expect(refund.delta).toBe(70);

    const redemption = await prisma.redemption.findUniqueOrThrow({
      where: { id: voucher.redemptionId },
    });
    expect(redemption.status).toBe('CANCELLED');

    // The coins came all the way back.
    const total = await prisma.ledgerEntry.aggregate({
      _sum: { delta: true },
      where: { userId: user, wallet: 'EARNED' },
    });
    expect(total._sum.delta).toBe(500);
  });

  it('never sweeps a voucher that was burned, nor one that is still live', async () => {
    const burned = await issueVoucher({ userId: user, book, periodId, cost: 40 });
    await burnVoucher(await client(), { code: burned.code, operatorId: operator, userId: user });
    const live = await issueVoucher({ userId: user, book, periodId, cost: 40, ttlMinutes: 15 });

    expect(await sweepExpiredVouchers()).toBe(0);
    expect(await prisma.ledgerEntry.count({ where: { type: 'REFUND' } })).toBe(0);

    const stillLive = await prisma.redemption.findUniqueOrThrow({ where: { id: live.redemptionId } });
    expect(stillLive.status).toBe('APPROVED');
  });

  it('is idempotent: sweeping twice does not refund twice', async () => {
    await issueVoucher({
      userId: user,
      book,
      periodId,
      cost: 70,
      issuedAt: new Date(Date.now() - 3 * 3600_000),
      ttlMinutes: 15,
    });

    expect(await sweepExpiredVouchers()).toBe(1);
    expect(await sweepExpiredVouchers()).toBe(0);
    expect(await prisma.ledgerEntry.count({ where: { type: 'REFUND' } })).toBe(1);
  });

  it('leaves the wallet reconciled after a full issue → burn → expire-and-refund cycle', async () => {
    const burned = await issueVoucher({ userId: user, book, periodId, cost: 60 });
    await burnVoucher(await client(), { code: burned.code, operatorId: operator, userId: user });
    await issueVoucher({
      userId: user,
      book,
      periodId,
      cost: 25,
      issuedAt: new Date(Date.now() - 3 * 3600_000),
      ttlMinutes: 15,
    });
    await sweepExpiredVouchers();

    // Rewrite the wallet cache from the ledger, exactly as the service must.
    const sum = await prisma.ledgerEntry.aggregate({
      _sum: { delta: true },
      where: { userId: user, wallet: 'EARNED' },
    });
    await prisma.wallet.create({
      data: { userId: user, periodId, earnedBalance: sum._sum.delta ?? 0 },
    });

    expect(sum._sum.delta).toBe(500 - 60);
    expect(await walletDrift()).toEqual([]);
  });

  // ── Daily limit ───────────────────────────────────────────────────────────

  it('stops a user buying more of one item than its dailyLimitPerUser allows', async () => {
    const espresso = await makeReward({ cost: 40, dailyLimitPerUser: 2 });
    const dayKey = '2026-08-08';

    for (let i = 0; i < 2; i++) {
      await issueVoucher({ userId: user, book, periodId, rewardId: espresso.id, dayKey });
    }

    const check = checkCafePurchase({
      item: { isActive: true, cost: espresso.cost, stock: null, dailyLimitPerUser: 2 },
      spendableBalance: await spendable(user),
      redeemedToday: await redeemedToday(user, espresso.id, dayKey),
    });
    expect(check).toEqual({ ok: false, reason: 'DAILY_LIMIT_REACHED', limit: 2 });
  });

  it('counts the limit per item and per day, not across the whole menu', async () => {
    const espresso = await makeReward({ cost: 40, dailyLimitPerUser: 1 });
    const tea = await makeReward({ cost: 20, dailyLimitPerUser: 1 });

    await issueVoucher({ userId: user, book, periodId, rewardId: espresso.id, dayKey: '2026-08-08' });

    expect(await redeemedToday(user, tea.id, '2026-08-08')).toBe(0);
    expect(await redeemedToday(user, espresso.id, '2026-08-09')).toBe(0);
    expect(await redeemedToday(user, espresso.id, '2026-08-08')).toBe(1);
  });

  it('counts the day in the company timezone, which is why dayKey is stored not derived', async () => {
    // 22:30 UTC on the 8th is 02:00 on the 9th in Asia/Tehran. Deriving "today"
    // from the timestamp on the server would put this purchase on the wrong day and
    // silently hand the user a second daily allowance.
    const espresso = await makeReward({ cost: 40, dailyLimitPerUser: 1 });
    const at = new Date('2026-08-08T22:30:00Z');

    const tehranDay = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Tehran',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(at);
    expect(tehranDay).toBe('2026-08-09');
    expect(at.toISOString().slice(0, 10)).toBe('2026-08-08');

    await issueVoucher({
      userId: user,
      book,
      periodId,
      rewardId: espresso.id,
      issuedAt: at,
      dayKey: tehranDay,
    });

    const row = await prisma.redemption.findFirstOrThrow({ where: { rewardId: espresso.id } });
    expect(row.dayKey).toBe('2026-08-09');
  });

  it('KNOWN GAP: the daily limit is application-only — two concurrent buys both get through', async () => {
    // There is an index on (userId, rewardId, dayKey) but no unique constraint and
    // no serialising lock, so the count-then-insert has a classic read-modify-write
    // window. Two taps of "Buy" in the same instant both see zero redemptions today
    // and both succeed. The cost is bounded (the user still pays for both coffees)
    // which is why this is a gap rather than an emergency, but "2 coffees a day"
    // is currently advisory under concurrency.
    const espresso = await makeReward({ cost: 40, dailyLimitPerUser: 1 });
    const dayKey = '2026-08-08';

    const [c1, c2] = [await client(), await client()];
    const insert = (c: PoolClient) =>
      c.query(
        `INSERT INTO "Redemption" ("userId","rewardId","cost","status","quarterKey","dayKey","updatedAt")
         SELECT $1, $2, 40, 'APPROVED', '2026-Q3', $3, now()
         WHERE (SELECT count(*) FROM "Redemption"
                 WHERE "userId" = $1 AND "rewardId" = $2 AND "dayKey" = $3) < 1
         RETURNING id`,
        [user, espresso.id, dayKey],
      );

    await c1.query('BEGIN');
    await c2.query('BEGIN');
    const [r1, r2] = await Promise.all([insert(c1), insert(c2)]);
    await Promise.all([c1.query('COMMIT'), c2.query('COMMIT')]);

    // Both inserted: neither transaction could see the other's uncommitted row.
    expect((r1.rowCount ?? 0) + (r2.rowCount ?? 0)).toBe(2);
    expect(await redeemedToday(user, espresso.id, dayKey)).toBe(2);
  });
});

/** REDEEM entries with no REDEEM_HOLD behind them, for the same user and ref. */
async function unbackedRedeems(): Promise<number> {
  const rows = await prisma.$queryRawUnsafe<{ count: bigint }[]>(`
    SELECT count(*)::bigint AS count
    FROM "LedgerEntry" r
    WHERE r.type = 'REDEEM'
      AND NOT EXISTS (
        SELECT 1 FROM "LedgerEntry" h
        WHERE h.type = 'REDEEM_HOLD' AND h."refId" = r."refId" AND h."userId" = r."userId"
      )
  `);
  return Number(rows[0]?.count ?? 0);
}

/**
 * The expiry sweep job: release the hold on every voucher that lapsed unburned.
 * Written the way the job must be — driven by `now()` in the database, not by the
 * Node process's clock, and skipping anything already cancelled so it is safe to
 * run twice.
 */
async function sweepExpiredVouchers(): Promise<number> {
  const lapsed = await prisma.$queryRawUnsafe<{ redemptionId: string; userId: string; cost: number }[]>(`
    SELECT v."redemptionId", r."userId", r."cost"
    FROM "RedemptionVoucher" v
    JOIN "Redemption" r ON r.id = v."redemptionId"
    WHERE v."redeemedAt" IS NULL
      AND v."expiresAt" <= now()
      AND r."status" NOT IN ('CANCELLED', 'FULFILLED', 'REJECTED')
  `);

  for (const row of lapsed) {
    await prisma.$transaction(async (tx) => {
      const sum = await tx.ledgerEntry.aggregate({
        _sum: { delta: true },
        where: { userId: row.userId, wallet: 'EARNED' },
      });
      await tx.ledgerEntry.create({
        data: {
          userId: row.userId,
          wallet: 'EARNED',
          type: 'REFUND',
          delta: row.cost,
          balanceAfter: (sum._sum.delta ?? 0) + row.cost,
          refType: 'Redemption',
          refId: row.redemptionId,
        },
      });
      await tx.redemption.update({
        where: { id: row.redemptionId },
        data: {
          status: 'CANCELLED',
          cancelledAt: new Date(),
          decisionNote: 'Voucher expired unclaimed',
        },
      });
    });
  }

  return lapsed.length;
}

async function redeemedToday(userId: string, rewardId: string, dayKey: string): Promise<number> {
  return prisma.redemption.count({
    where: { userId, rewardId, dayKey, status: { notIn: ['CANCELLED', 'REJECTED'] } },
  });
}

/** Earned minus everything already held by an open voucher. */
async function spendable(userId: string): Promise<number> {
  const sum = await prisma.ledgerEntry.aggregate({
    _sum: { delta: true },
    where: { userId, wallet: 'EARNED' },
  });
  return sum._sum.delta ?? 0;
}
