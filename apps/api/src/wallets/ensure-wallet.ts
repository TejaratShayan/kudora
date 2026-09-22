import type { TransactionClient } from '../prisma/prisma.service.js';
import type { Wallet } from '../generated/prisma/client.js';

/**
 * The wallet for (user, period) — created carrying the balance forward if it did
 * not exist yet.
 *
 * ── EARNED COINS CROSS THE PERIOD BOUNDARY, GIVING DOES NOT ──────────────────
 *
 * `Wallet` is keyed on (user, period), so a new period means a new row, and a new
 * row starts at zero. Giving SHOULD start at zero: the allowance is monthly and
 * expires, which is the whole point of the countdown on the balances card. Earned
 * should not — the schema says in as many words that it never expires, and the café
 * is where it is spent whenever somebody chooses to.
 *
 * ── WHY THIS IS ONE FUNCTION AND NOT A STEP IN THE ROLLOVER ──────────────────
 *
 * The carry used to live inside the monthly grant, which made it conditional on the
 * rollover reaching that person FIRST. It does not always:
 *
 *   - the rollover skips anybody resolving to a zero allowance, so a per-user
 *     override of 0 meant no wallet was ever created by it;
 *   - its roster is active, unsuspended, non-service accounts, so somebody
 *     reinstated mid-month is not in it;
 *   - it opens the period and then grants one person per transaction, so a
 *     recognition sent in that window reaches a receiver who has not been granted.
 *
 * In each case some other path — a recognition, a redemption, a celebration grant —
 * created the row first, at zero, and the balance was gone. Worse, the next month's
 * rollover carries from "the most recent existing wallet", which was by then that
 * zeroed row, so the loss became permanent. Putting the carry in the creation itself
 * makes the question of who gets there first irrelevant.
 *
 * `heldBalance` is carried for the same reason: an open redemption hold outlives the
 * month it was taken in, and a hold stranded against a wallet that no longer admits
 * to holding it is a voucher nobody can refund.
 *
 * Carried from the most recent EXISTING wallet rather than from "last month":
 * somebody suspended for a period, or a deployment that skipped a rollover, has a
 * gap, and the balance belongs to the person rather than to an unbroken run of
 * months.
 *
 * NO LEDGER ENTRY, deliberately. Nothing moved — the coins were credited once, when
 * they were received, and this is the same balance in a new container. `balanceAfter`
 * is an absolute running figure, so the next entry reads the carried balance and
 * stays correct. A reconciliation that ever sums deltas WITHIN one period has to know
 * this, which is why it is written here rather than left to be inferred.
 */
export async function ensureWallet(
  tx: TransactionClient,
  userId: string,
  periodId: string,
): Promise<Wallet> {
  const previous = await tx.wallet.findFirst({
    where: { userId, periodId: { not: periodId } },
    orderBy: { period: { opensAt: 'desc' } },
    select: {
      earnedBalance: true,
      heldBalance: true,
      lifetimeGiven: true,
      lifetimeEarned: true,
    },
  });

  return tx.wallet.upsert({
    where: { userId_periodId: { userId, periodId } },
    // Never on update: a wallet that already exists has been spent from, and
    // re-seeding it would overwrite real movement with a stale figure.
    update: {},
    create: {
      userId,
      periodId,
      ...(previous === null
        ? {}
        : {
            earnedBalance: previous.earnedBalance,
            heldBalance: previous.heldBalance,
            lifetimeGiven: previous.lifetimeGiven,
            lifetimeEarned: previous.lifetimeEarned,
          }),
    },
  });
}

/**
 * The wallet an open hold lives on: this period's, or the most recent one.
 *
 * Settling a hold used to be written as
 * `updateMany({ where: { userId, ...(period === null ? {} : { periodId }) } })`,
 * which is correct only while a period is open. With none open — between a close
 * and the next rollover, or on a deployment where the rollover has not run — the
 * filter collapses to the user alone and the decrement lands on EVERY wallet that
 * person has ever had, rewriting the held figure on months that closed long ago.
 *
 * Returns null when the person has no wallet at all, which is a real state (nobody
 * has granted them anything yet) and not an error: there is then no held balance to
 * settle, only a ledger entry to record.
 */
export async function heldWalletOf(
  tx: TransactionClient,
  userId: string,
  openPeriodId: string | null,
): Promise<Wallet | null> {
  if (openPeriodId !== null) {
    return tx.wallet.findUnique({ where: { userId_periodId: { userId, periodId: openPeriodId } } });
  }
  return tx.wallet.findFirst({ where: { userId }, orderBy: { period: { opensAt: 'desc' } } });
}
