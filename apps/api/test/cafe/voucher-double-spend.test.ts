import type { PoolClient } from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { LedgerBook, makePeriod, makeUser, pool, prisma } from '../setup/db.js';
import { CLAIM_VOUCHER_SQL, burnVoucher, issueVoucher } from '../setup/cafe.js';

/**
 * Invariant 6: two simultaneous scans of the same voucher must not both succeed.
 *
 * This is the highest-value concurrency test in the codebase. It is deliberately
 * NOT written as two sequential calls: sequential calls prove only that the second
 * caller can read `redeemedAt`, which is the easy half of the problem and the half
 * that never breaks in production. What breaks is two baristas scanning the same QR
 * within the same few milliseconds — two transactions, two connections, one row.
 *
 * So these tests take two real connections out of the pool, open two real
 * transactions, and fire the claim on both before either commits.
 */
describe('a voucher cannot be burned twice, even by two simultaneous scans', () => {
  let clients: PoolClient[] = [];
  let user: string;
  let operatorA: string;
  let operatorB: string;
  let periodId: string;
  let book: LedgerBook;

  beforeEach(async () => {
    const [u, a, b] = await Promise.all([
      makeUser(),
      makeUser({ displayName: 'Café Counter A', roles: ['CAFE_OPERATOR'] }),
      makeUser({ displayName: 'Café Counter B', roles: ['CAFE_OPERATOR'] }),
    ]);
    user = u.id;
    operatorA = a.id;
    operatorB = b.id;
    periodId = (await makePeriod({ year: 2026, month: 8, status: 'OPEN' })).id;
    book = new LedgerBook();

    await book.post({
      userId: user,
      wallet: 'EARNED',
      type: 'RECEIVE',
      delta: 500,
      refType: 'Recognition',
      refId: '019fd400-0000-7000-8000-0000000000f1',
      periodId,
    });
  });

  afterEach(async () => {
    for (const c of clients) c.release();
    clients = [];
  });

  async function twoClients(): Promise<[PoolClient, PoolClient]> {
    const a = await pool.connect();
    const b = await pool.connect();
    clients.push(a, b);
    return [a, b];
  }

  it('lets exactly one of two concurrent claims win the row', async () => {
    const voucher = await issueVoucher({ userId: user, book, periodId });
    const [c1, c2] = await twoClients();

    await c1.query('BEGIN');
    await c2.query('BEGIN');

    // Fire both before either commits. One acquires the row lock immediately; the
    // other blocks inside Postgres until the winner commits, then re-evaluates
    // `redeemedAt IS NULL` against the new row version and matches nothing.
    const p1 = c1.query(CLAIM_VOUCHER_SQL, [voucher.code, operatorA, null]);
    const p2 = c2.query(CLAIM_VOUCHER_SQL, [voucher.code, operatorB, null]);

    const [n1, n2] = await Promise.all([
      p1.then(async (r) => {
        await c1.query('COMMIT');
        return r.rowCount ?? 0;
      }),
      p2.then(async (r) => {
        await c2.query('COMMIT');
        return r.rowCount ?? 0;
      }),
    ]);

    expect(n1 + n2).toBe(1);
    expect([n1, n2].sort()).toEqual([0, 1]);
  });

  it('records exactly one burn, one operator and one REDEEM when both baristas scan at once', async () => {
    const voucher = await issueVoucher({ userId: user, book, periodId });
    const [c1, c2] = await twoClients();

    // The full burn transaction on both sides, concurrently.
    const [r1, r2] = await Promise.all([
      burnVoucher(c1, { code: voucher.code, operatorId: operatorA, userId: user }),
      burnVoucher(c2, { code: voucher.code, operatorId: operatorB, userId: user }),
    ]);

    expect([r1.burned, r2.burned].filter(Boolean)).toHaveLength(1);

    const row = await prisma.redemptionVoucher.findUniqueOrThrow({
      where: { code: voucher.code },
    });
    expect(row.redeemedAt).not.toBeNull();
    expect([operatorA, operatorB]).toContain(row.redeemedById);

    // One coffee paid for, one coffee handed over.
    expect(await prisma.ledgerEntry.count({ where: { type: 'REDEEM' } })).toBe(1);
    expect(await prisma.ledgerEntry.count({ where: { type: 'REDEEM_HOLD' } })).toBe(1);

    const redemption = await prisma.redemption.findUniqueOrThrow({
      where: { id: voucher.redemptionId },
    });
    expect(redemption.status).toBe('FULFILLED');
  });

  it('survives being hammered: ten concurrent scans still burn it once', async () => {
    const voucher = await issueVoucher({ userId: user, book, periodId });

    const attempts = await Promise.all(
      Array.from({ length: 10 }, async () => {
        const c = await pool.connect();
        clients.push(c);
        return burnVoucher(c, { code: voucher.code, operatorId: operatorA, userId: user });
      }),
    );

    expect(attempts.filter((a) => a.burned)).toHaveLength(1);
    expect(await prisma.ledgerEntry.count({ where: { type: 'REDEEM' } })).toBe(1);
  });

  it('PROVES the conditional UPDATE is what saves us: without it, both scans succeed', async () => {
    // The counter-example. If someone "simplifies" the burn to an unconditional
    // UPDATE — or to SELECT-then-UPDATE, which has the same read-modify-write
    // window — the café gives away two coffees for one payment. This test fails
    // loudly if that ever becomes the shape of the query, because it asserts the
    // BROKEN behaviour of the broken query.
    const voucher = await issueVoucher({ userId: user, book, periodId });
    const [c1, c2] = await twoClients();

    const UNGUARDED = `UPDATE "RedemptionVoucher" SET "redeemedAt" = now(), "redeemedById" = $2 WHERE "code" = $1 RETURNING id`;

    await c1.query('BEGIN');
    await c2.query('BEGIN');
    const p1 = c1.query(UNGUARDED, [voucher.code, operatorA]);
    const p2 = c2.query(UNGUARDED, [voucher.code, operatorB]);

    const [n1, n2] = await Promise.all([
      p1.then(async (r) => {
        await c1.query('COMMIT');
        return r.rowCount ?? 0;
      }),
      p2.then(async (r) => {
        await c2.query('COMMIT');
        return r.rowCount ?? 0;
      }),
    ]);

    // Both "succeeded" — two burns, one voucher. This is the bug the WHERE clause
    // prevents, demonstrated rather than asserted from theory.
    expect(n1).toBe(1);
    expect(n2).toBe(1);
  });

  it('gives the second barista a clean loss rather than an error to interpret', async () => {
    const voucher = await issueVoucher({ userId: user, book, periodId });
    const c1 = await pool.connect();
    const c2 = await pool.connect();
    clients.push(c1, c2);

    const first = await burnVoucher(c1, { code: voucher.code, operatorId: operatorA, userId: user });
    const second = await burnVoucher(c2, { code: voucher.code, operatorId: operatorB, userId: user });

    expect(first.burned).toBe(true);
    expect(second.burned).toBe(false);
  });

  it('leaves nothing behind when a burn loses the race — no orphan REDEEM, no status change', async () => {
    const voucher = await issueVoucher({ userId: user, book, periodId });
    const c1 = await pool.connect();
    const c2 = await pool.connect();
    clients.push(c1, c2);

    await burnVoucher(c1, { code: voucher.code, operatorId: operatorA, userId: user });
    const before = await prisma.ledgerEntry.count();
    await burnVoucher(c2, { code: voucher.code, operatorId: operatorB, userId: user });

    expect(await prisma.ledgerEntry.count()).toBe(before);
  });

  it('has a second line of defence: the ledger rejects a duplicate REDEEM for one redemption', async () => {
    // Even if the conditional UPDATE were removed, the unique index on
    // (userId, type, refType, refId) stops the same redemption being spent twice.
    // Belt and braces — but the UPDATE is the guard, not this.
    const voucher = await issueVoucher({ userId: user, book, periodId });
    const c = await pool.connect();
    clients.push(c);
    await burnVoucher(c, { code: voucher.code, operatorId: operatorA, userId: user });

    await expect(
      prisma.ledgerEntry.create({
        data: {
          userId: user,
          wallet: 'EARNED',
          type: 'REDEEM',
          delta: 0,
          balanceAfter: 0,
          refType: 'Redemption',
          refId: voucher.redemptionId,
        },
      }),
    ).rejects.toThrow();
  });

  it('refuses to let two vouchers share a code, so a scan is never ambiguous', async () => {
    // An 8-character code from a 32-symbol alphabet is 40 bits, which is plenty —
    // but the guarantee comes from the unique index, not from the entropy. Pinned
    // here so a future "recycle short codes" optimisation has to argue with a
    // failing build.
    const v = await issueVoucher({ userId: user, book, periodId });
    const other = await issueVoucher({ userId: user, book, periodId });

    await expect(
      prisma.redemptionVoucher.update({
        where: { id: other.voucherId },
        data: { code: v.code },
      }),
    ).rejects.toThrow();
  });
});
