import { applyMultiplier, applyPairCap } from '@kudora/shared';
import { beforeEach, describe, expect, it } from 'vitest';

import { LedgerBook, makePeriod, makeUser, prisma } from '../setup/db.js';
import {
  balanceAfterBreaks,
  sendReceiveTotals,
  walletDrift,
} from '../setup/reconcile.js';

/**
 * Invariants 3 and 4: coin conservation, and no wallet drift.
 *
 * The fixture below is a small but complete month: grants, sends with a multiplier
 * bonus, a pair-cap forfeit, a redemption hold that settles, a hold that is
 * refunded, and a period close that expires the unused allowance. Every movement
 * goes through `LedgerBook`, so `balanceAfter` is arithmetic and the wallet rows
 * are written from the ledger rather than invented — exactly the discipline the
 * API code must follow.
 */
describe('coins are conserved and wallets never drift from the ledger', () => {
  interface World {
    alice: string;
    bob: string;
    carol: string;
    closed: string;
    open: string;
    book: LedgerBook;
  }

  let w: World;

  beforeEach(async () => {
    const [alice, bob, carol] = await Promise.all([makeUser(), makeUser(), makeUser()]);
    const closed = await makePeriod({ year: 2026, month: 7, status: 'CLOSED' });
    const open = await makePeriod({ year: 2026, month: 8, status: 'OPEN' });
    const book = new LedgerBook();

    w = { alice: alice.id, bob: bob.id, carol: carol.id, closed: closed.id, open: open.id, book };

    // ── July: granted, partly given away, the rest expires ────────────────────
    for (const u of [w.alice, w.bob, w.carol]) {
      await book.post({
        userId: u,
        wallet: 'GIVING',
        type: 'MONTHLY_GRANT',
        delta: 500,
        refType: 'AllowancePeriod',
        refId: w.closed,
        periodId: w.closed,
      });
    }

    await send({ from: w.alice, to: w.bob, amount: 100, bps: 12500, periodId: w.closed });
    await send({ from: w.bob, to: w.carol, amount: 50, bps: 10000, periodId: w.closed });

    for (const u of [w.alice, w.bob, w.carol]) {
      const left = book.balance(u, 'GIVING');
      if (left > 0) {
        await book.post({
          userId: u,
          wallet: 'GIVING',
          type: 'EXPIRY',
          delta: -left,
          refType: 'AllowancePeriod',
          refId: w.closed,
          periodId: w.closed,
        });
      }
      await book.snapshotWallet(u, w.closed);
    }

    // ── August: granted again, more giving, plus a redemption lifecycle ───────
    for (const u of [w.alice, w.bob, w.carol]) {
      await book.post({
        userId: u,
        wallet: 'GIVING',
        type: 'MONTHLY_GRANT',
        delta: 500,
        refType: 'AllowancePeriod',
        refId: w.open,
        periodId: w.open,
      });
    }

    await send({ from: w.carol, to: w.alice, amount: 75, bps: 11000, periodId: w.open });
    await send({ from: w.bob, to: w.alice, amount: 25, bps: 10000, periodId: w.open });

    // Bob buys something: held, then settled with a zero-delta REDEEM.
    const settled = '019fd400-0000-7000-8000-00000000c001';
    await book.post({
      userId: w.bob,
      wallet: 'EARNED',
      type: 'REDEEM_HOLD',
      delta: -60,
      refType: 'Redemption',
      refId: settled,
      periodId: w.open,
    });
    await book.post({
      userId: w.bob,
      wallet: 'EARNED',
      type: 'REDEEM',
      delta: 0,
      refType: 'Redemption',
      refId: settled,
      periodId: w.open,
    });

    // Carol buys something that expires unburned: held, then refunded.
    const lapsed = '019fd400-0000-7000-8000-00000000c002';
    await book.post({
      userId: w.carol,
      wallet: 'EARNED',
      type: 'REDEEM_HOLD',
      delta: -40,
      refType: 'Redemption',
      refId: lapsed,
      periodId: w.open,
    });
    await book.post({
      userId: w.carol,
      wallet: 'EARNED',
      type: 'REFUND',
      delta: 40,
      refType: 'Redemption',
      refId: lapsed,
      periodId: w.open,
    });

    for (const u of [w.alice, w.bob, w.carol]) await book.snapshotWallet(u, w.open);
  });

  /**
   * One recognition, posted the way the service layer must: the sender is charged
   * face value from GIVING, the receiver is credited face value to EARNED, the
   * multiplier top-up is a separate company-funded BONUS, and the pair cap claws
   * back the excess as PAIR_CAP_FORFEIT.
   */
  async function send(o: {
    from: string;
    to: string;
    amount: number;
    bps: number;
    periodId: string;
  }): Promise<void> {
    const credited = applyMultiplier(o.amount, o.bps);
    const bonus = credited - o.amount;

    const rec = await prisma.recognition.create({
      data: {
        senderId: o.from,
        receiverId: o.to,
        amount: o.amount,
        bonusAmount: bonus,
        multiplierBps: o.bps,
        message: 'Stayed on the call until the customer was actually unblocked.',
        spendableAmount: credited,
      },
    });

    const ref = { refType: 'Recognition', refId: rec.id };
    await w.book.post({ userId: o.from, wallet: 'GIVING', type: 'SEND', delta: -o.amount, ...ref, periodId: o.periodId });
    await w.book.post({ userId: o.to, wallet: 'EARNED', type: 'RECEIVE', delta: o.amount, ...ref, periodId: o.periodId });
    if (bonus > 0) {
      await w.book.post({ userId: o.to, wallet: 'EARNED', type: 'BONUS', delta: bonus, ...ref, periodId: o.periodId });
    }
  }

  it('has every Kudo that left a giving allowance arrive in an earned balance', async () => {
    const { sent, received } = await sendReceiveTotals();
    expect(sent).toBe(received);
    expect(sent).toBeGreaterThan(0);
  });

  it('finds no drift between any wallet and the ledger that produced it', async () => {
    expect(await walletDrift()).toEqual([]);
  });

  it('records a balanceAfter on every entry that matches the running total', async () => {
    expect(await balanceAfterBreaks()).toBe(0);
  });

  it('collapses lifetime giving to the current allowance, because closed periods expire', async () => {
    // This is why the reconciliation query can compare a lifetime ledger sum
    // against a single period's wallet: EXPIRY zeroes each closed period.
    const wallets = await prisma.wallet.findMany({
      where: { periodId: w.closed },
      select: { givingBalance: true },
    });
    expect(wallets.every((x) => x.givingBalance === 0)).toBe(true);
  });

  it('DETECTS drift the moment a balance is written that the ledger does not justify', async () => {
    // The whole point of the nightly job. If this test ever passes with an empty
    // drift list, the reconciliation query is not actually checking anything.
    await prisma.wallet.updateMany({
      where: { userId: w.alice, periodId: w.open },
      data: { earnedBalance: { increment: 1000 } },
    });

    const drift = await walletDrift();
    expect(drift).toHaveLength(1);
    expect(drift[0]?.userId).toBe(w.alice);
    expect(drift[0]?.earnedBalance).toBe(drift[0]!.earnedFromLedger + 1000);
  });

  it('DETECTS a coin conservation break when a RECEIVE is posted without a SEND', async () => {
    // Minting. There is no database constraint against this — conservation is a
    // whole-book property, so only this check catches it.
    await prisma.ledgerEntry.create({
      data: {
        userId: w.alice,
        wallet: 'EARNED',
        type: 'RECEIVE',
        delta: 9999,
        balanceAfter: 0,
        refType: 'Recognition',
        refId: '019fd400-0000-7000-8000-00000000dead',
      },
    });

    const { sent, received } = await sendReceiveTotals();
    expect(received).toBe(sent + 9999);
  });

  it('keeps a redemption hold and its settlement from changing the total in the book', async () => {
    // REDEEM_HOLD debits, REDEEM is zero-delta, REFUND credits back. A settled
    // purchase costs exactly the item's price; a lapsed one costs nothing.
    const bob = await prisma.ledgerEntry.aggregate({
      _sum: { delta: true },
      where: { userId: w.bob, type: { in: ['REDEEM_HOLD', 'REDEEM'] } },
    });
    expect(bob._sum.delta).toBe(-60);

    const carol = await prisma.ledgerEntry.aggregate({
      _sum: { delta: true },
      where: { userId: w.carol, type: { in: ['REDEEM_HOLD', 'REFUND'] } },
    });
    expect(carol._sum.delta).toBe(0);
  });

  it('keeps conservation intact when the pair cap forfeits part of a recognition', async () => {
    // PAIR_CAP_FORFEIT is a claw-back from the receiver, not a reversal of the
    // sender's charge, so SEND and RECEIVE must still match afterwards.
    const before = await sendReceiveTotals();

    const rec = await prisma.recognition.create({
      data: {
        senderId: w.alice,
        receiverId: w.bob,
        amount: 100,
        message: 'Reviewed my migration PR at 11pm the night before release.',
      },
    });
    const { spendable, forfeited } = applyPairCap({
      faceValue: 100,
      alreadySpendable: 130,
      cap: 150,
    });
    expect({ spendable, forfeited }).toEqual({ spendable: 20, forfeited: 80 });

    const ref = { refType: 'Recognition', refId: rec.id };
    await w.book.post({ userId: w.alice, wallet: 'GIVING', type: 'SEND', delta: -100, ...ref, periodId: w.open });
    await w.book.post({ userId: w.bob, wallet: 'EARNED', type: 'RECEIVE', delta: 100, ...ref, periodId: w.open });
    await w.book.post({ userId: w.bob, wallet: 'EARNED', type: 'PAIR_CAP_FORFEIT', delta: -forfeited, ...ref, periodId: w.open });

    const after = await sendReceiveTotals();
    expect(after.sent).toBe(after.received);
    expect(after.sent).toBe(before.sent + 100);

    await w.book.snapshotWallet(w.alice, w.open);
    await w.book.snapshotWallet(w.bob, w.open);
    expect(await walletDrift()).toEqual([]);
  });

  it('KNOWN GAP: nothing ties Wallet.heldBalance to the ledger', async () => {
    // The schema says "Spendable = earnedBalance - heldBalance", but the ledger
    // model in use debits held coins straight out of EARNED via REDEEM_HOLD and
    // leaves heldBalance at 0 (this matches the seeded dev database: 24 holds, and
    // sum(heldBalance) = 0). The two models disagree about the same coins, and no
    // constraint, trigger or reconciliation query relates heldBalance to the
    // journal — so a service that follows the schema comment instead of the seed
    // will double-count every hold and nothing will notice.
    //
    // This test pins the CURRENT behaviour so the ambiguity is visible. When the
    // API settles on one model, this should be replaced with a real assertion.
    const held = await prisma.wallet.aggregate({ _sum: { heldBalance: true } });
    const holds = await prisma.ledgerEntry.count({ where: { type: 'REDEEM_HOLD' } });

    expect(holds).toBeGreaterThan(0);
    expect(held._sum.heldBalance).toBe(0);

    // Freely writable to any value the CHECK constraints tolerate: unreconciled.
    await prisma.wallet.updateMany({
      where: { userId: w.bob, periodId: w.open },
      data: { heldBalance: 1 },
    });
    expect(await walletDrift()).toEqual([]);
  });
});
