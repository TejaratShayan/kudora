import { describe, expect, it } from 'vitest';

import { makePeriod, makeUser, prisma } from '../setup/db.js';

/**
 * Invariant 2: the coin CHECK constraints.
 *
 * These exist so a bug in the service layer cannot corrupt the ledger. Every test
 * here bypasses the service layer entirely and writes through Prisma / raw SQL,
 * which is the whole point — if the only thing stopping a negative balance is a
 * TypeScript `if`, these tests fail.
 */
describe('a recognition must be worth something and must go to someone else', () => {
  it('rejects a recognition worth zero Kudos', async () => {
    const a = await makeUser();
    const b = await makeUser();
    await expect(
      prisma.recognition.create({
        data: { senderId: a.id, receiverId: b.id, amount: 0, message: 'Thanks for nothing.' },
      }),
    ).rejects.toThrow(/Recognition_amount_positive/);
  });

  it('rejects a recognition worth a negative amount', async () => {
    const a = await makeUser();
    const b = await makeUser();
    await expect(
      prisma.recognition.create({
        data: { senderId: a.id, receiverId: b.id, amount: -50, message: 'Give me your Kudos.' },
      }),
    ).rejects.toThrow(/Recognition_amount_positive/);
  });

  it('rejects a negative multiplier bonus, which would silently claw back face value', async () => {
    const a = await makeUser();
    const b = await makeUser();
    await expect(
      prisma.recognition.create({
        data: {
          senderId: a.id,
          receiverId: b.id,
          amount: 50,
          bonusAmount: -10,
          message: 'Great work on the migration.',
        },
      }),
    ).rejects.toThrow(/Recognition_bonus_non_negative/);
  });

  it('rejects sending a recognition to yourself', async () => {
    const a = await makeUser();
    await expect(
      prisma.recognition.create({
        data: { senderId: a.id, receiverId: a.id, amount: 25, message: 'I am great.' },
      }),
    ).rejects.toThrow(/Recognition_no_self_send/);
  });

  it('accepts an ordinary recognition, so the constraints are not blocking real use', async () => {
    const a = await makeUser();
    const b = await makeUser();
    await expect(
      prisma.recognition.create({
        data: {
          senderId: a.id,
          receiverId: b.id,
          amount: 25,
          bonusAmount: 3,
          message: 'Caught the data-loss bug in my migration PR.',
        },
      }),
    ).resolves.toBeTruthy();
  });
});

describe('a wallet balance can never go negative, and held can never exceed earned', () => {
  async function aWallet(data: {
    givingBalance?: number;
    earnedBalance?: number;
    heldBalance?: number;
  }): Promise<unknown> {
    const user = await makeUser();
    const period = await makePeriod();
    return prisma.wallet.create({ data: { userId: user.id, periodId: period.id, ...data } });
  }

  it('rejects a negative giving balance', async () => {
    await expect(aWallet({ givingBalance: -1 })).rejects.toThrow(/Wallet_balances_non_negative/);
  });

  it('rejects a negative earned balance', async () => {
    await expect(aWallet({ earnedBalance: -1 })).rejects.toThrow(/Wallet_balances_non_negative/);
  });

  it('rejects a negative held balance', async () => {
    await expect(
      aWallet({ earnedBalance: 100, heldBalance: -1 }),
    ).rejects.toThrow(/Wallet_balances_non_negative/);
  });

  it('ALLOWS held to exceed earned, because held coins have already left earned', async () => {
    // Corrected model (migration 20260808140000). REDEEM_HOLD posts a NEGATIVE delta
    // against the EARNED wallet at issue time, so earnedBalance is already net of
    // every open hold and `spendable == earnedBalance`. heldBalance is a display-only
    // counter for "60ᵏ pending at the café".
    //
    // Hold your entire balance and you legitimately sit at earned 0 / held 60. The
    // old `Wallet_held_within_earned` CHECK encoded the opposite ("spendable =
    // earned - held") and was dropped: it would have rejected a correct state, while
    // the comment it enforced would have made services double-count every hold.
    await expect(aWallet({ earnedBalance: 0, heldBalance: 60 })).resolves.toBeTruthy();
  });

  it('allows holding exactly the whole earned balance', async () => {
    await expect(aWallet({ earnedBalance: 50, heldBalance: 50 })).resolves.toBeTruthy();
  });

  it('still rejects a negative held balance', async () => {
    // Dropping the held-within-earned CHECK must not weaken non-negativity: a
    // negative hold would mean releasing coins that were never held.
    await expect(aWallet({ earnedBalance: 100, heldBalance: -5 })).rejects.toThrow(
      /Wallet_balances_non_negative/,
    );
  });

  it('allows an UPDATE that leaves held above earned, for the same reason', async () => {
    const user = await makeUser();
    const period = await makePeriod();
    const wallet = await prisma.wallet.create({
      data: { userId: user.id, periodId: period.id, earnedBalance: 100, heldBalance: 100 },
    });
    // This is the NORMAL café shape, not a dangerous one: the user held their whole
    // balance, so REDEEM_HOLD already drove earnedBalance down. heldBalance trails
    // behind until the voucher is burned or expires. Under the old CHECK this
    // correct sequence was rejected.
    await expect(
      prisma.wallet.update({ where: { id: wallet.id }, data: { earnedBalance: 40 } }),
    ).resolves.toBeTruthy();
  });

  it('rejects spending below zero via a decrement, which is how drift actually happens', async () => {
    const user = await makeUser();
    const period = await makePeriod();
    const wallet = await prisma.wallet.create({
      data: { userId: user.id, periodId: period.id, givingBalance: 30 },
    });
    await expect(
      prisma.wallet.update({ where: { id: wallet.id }, data: { givingBalance: { decrement: 50 } } }),
    ).rejects.toThrow(/Wallet_balances_non_negative/);
  });
});

describe('every ledger entry moves coins, except REDEEM which closes a hold', () => {
  async function post(type: string, delta: number): Promise<unknown> {
    const user = await makeUser();
    return prisma.ledgerEntry.create({
      data: {
        userId: user.id,
        wallet: 'EARNED',
        type: type as never,
        delta,
        balanceAfter: 0,
      },
    });
  }

  it('rejects a zero-delta SEND', async () => {
    await expect(post('SEND', 0)).rejects.toThrow(/LedgerEntry_delta_meaningful/);
  });

  it('rejects a zero-delta RECEIVE', async () => {
    await expect(post('RECEIVE', 0)).rejects.toThrow(/LedgerEntry_delta_meaningful/);
  });

  it('rejects a zero-delta REFUND — a refund of nothing is a bug, not a record', async () => {
    await expect(post('REFUND', 0)).rejects.toThrow(/LedgerEntry_delta_meaningful/);
  });

  it('rejects a zero-delta ADMIN_ADJUST', async () => {
    await expect(post('ADMIN_ADJUST', 0)).rejects.toThrow(/LedgerEntry_delta_meaningful/);
  });

  it('rejects a zero-delta PAIR_CAP_FORFEIT', async () => {
    await expect(post('PAIR_CAP_FORFEIT', 0)).rejects.toThrow(/LedgerEntry_delta_meaningful/);
  });

  it('accepts a zero-delta REDEEM, the state transition that closes a hold', async () => {
    // The coins already left the wallet at REDEEM_HOLD; REDEEM records that the
    // hold became a spend. It is the single legitimate zero-delta entry.
    await expect(post('REDEEM', 0)).resolves.toBeTruthy();
  });

  it('still accepts a non-zero REDEEM, so the exception is a widening not a rule', async () => {
    await expect(post('REDEEM', -60)).resolves.toBeTruthy();
  });

  it('leaves the constraint in place for every other type, checked exhaustively', async () => {
    // If a new LedgerType is added, this fails until someone decides whether a
    // zero delta is meaningful for it.
    const rows = await prisma.$queryRawUnsafe<{ label: string }[]>(`
      SELECT e.enumlabel AS label FROM pg_enum e
      JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = 'LedgerType'
    `);
    const types = rows.map((r) => r.label).sort();
    expect(types).toEqual(
      [
        // Peer-to-peer and period movements
        'ADMIN_ADJUST',
        'BONUS',
        'EXPIRY',
        'MONTHLY_GRANT',
        'PAIR_CAP_FORFEIT',
        'RECEIVE',
        'REDEEM',
        'REDEEM_HOLD',
        'REFUND',
        'SEND',
        // Company-funded coin sources (feature 7 / 9). Reviewed when added: each
        // creates coins, so a zero delta is NOT meaningful for any of them — a
        // celebration configured to pay nothing writes a SystemGrant row and no
        // ledger entry at all, rather than a zero-delta entry.
        'ACHIEVEMENT_AWARD',
        'ANNIVERSARY_GRANT',
        'BIRTHDAY_GRANT',
      ].sort(),
    );

    for (const type of types.filter((t) => t !== 'REDEEM')) {
      await expect(post(type, 0)).rejects.toThrow(/LedgerEntry_delta_meaningful/);
    }
  });
});
