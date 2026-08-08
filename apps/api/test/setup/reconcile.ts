import { prisma } from './db.js';

/**
 * The nightly reconciliation job's core query, written once here so the tests
 * assert against the same rule the job will.
 *
 * THE RULE. `LedgerEntry` is the source of truth; `Wallet` is a derived cache. So
 * for the wallet attached to the OPEN allowance period:
 *
 *   givingBalance === Σ delta over all of the user's GIVING entries, ever
 *   earnedBalance === Σ delta over all of the user's EARNED entries, ever
 *
 * "ever" rather than "this period" is correct, and is a property of the design
 * rather than a shortcut: giving does not roll over, and every closed period posts
 * an EXPIRY entry that zeroes whatever was left. So the lifetime GIVING sum
 * collapses to exactly the current period's balance. Earned never expires, so its
 * lifetime sum is the balance by definition.
 */
export interface WalletDrift {
  userId: string;
  givingBalance: number;
  givingFromLedger: number;
  earnedBalance: number;
  earnedFromLedger: number;
}

export async function walletDrift(): Promise<WalletDrift[]> {
  const rows = await prisma.$queryRawUnsafe<
    {
      userId: string;
      givingBalance: number;
      givingFromLedger: bigint | null;
      earnedBalance: number;
      earnedFromLedger: bigint | null;
    }[]
  >(`
    SELECT
      w."userId",
      w."givingBalance",
      COALESCE(l.giving, 0) AS "givingFromLedger",
      w."earnedBalance",
      COALESCE(l.earned, 0) AS "earnedFromLedger"
    FROM "Wallet" w
    JOIN "AllowancePeriod" p ON p.id = w."periodId" AND p.status = 'OPEN'
    LEFT JOIN (
      SELECT "userId",
             sum(delta) FILTER (WHERE wallet = 'GIVING') AS giving,
             sum(delta) FILTER (WHERE wallet = 'EARNED') AS earned
      FROM "LedgerEntry" GROUP BY "userId"
    ) l ON l."userId" = w."userId"
    WHERE w."givingBalance" <> COALESCE(l.giving, 0)
       OR w."earnedBalance" <> COALESCE(l.earned, 0)
  `);

  return rows.map((r) => ({
    userId: r.userId,
    givingBalance: r.givingBalance,
    givingFromLedger: Number(r.givingFromLedger ?? 0),
    earnedBalance: r.earnedBalance,
    earnedFromLedger: Number(r.earnedFromLedger ?? 0),
  }));
}

/**
 * Coin conservation: every Kudo debited from a giving allowance by a SEND landed
 * in exactly one earned balance as a RECEIVE, at face value.
 *
 * BONUS (company pool top-up) and PAIR_CAP_FORFEIT (anti-trading claw-back) are
 * deliberately excluded — they are not transfers between people, and folding them
 * in would hide a genuine SEND/RECEIVE mismatch behind an unrelated number.
 */
export async function sendReceiveTotals(): Promise<{ sent: number; received: number }> {
  const [sends, receives] = await Promise.all([
    prisma.ledgerEntry.aggregate({ _sum: { delta: true }, where: { type: 'SEND' } }),
    prisma.ledgerEntry.aggregate({ _sum: { delta: true }, where: { type: 'RECEIVE' } }),
  ]);
  return { sent: -(sends._sum.delta ?? 0), received: receives._sum.delta ?? 0 };
}

/**
 * Coins are never created or destroyed outside the two funded sources.
 *
 * Sum of every delta in the book must equal:
 *   grants + company-pool bonuses + admin adjustments
 *   − expiries − forfeits − spends
 * which, expressed as an identity, is simply: the total of all deltas equals the
 * total of all balances the wallets claim to hold.
 */
export async function bookTotal(): Promise<number> {
  const agg = await prisma.ledgerEntry.aggregate({ _sum: { delta: true } });
  return agg._sum.delta ?? 0;
}

/** Every `balanceAfter` must be the running total of that user's wallet up to it. */
export async function balanceAfterBreaks(): Promise<number> {
  const rows = await prisma.$queryRawUnsafe<{ count: bigint }[]>(`
    SELECT count(*)::bigint AS count FROM (
      SELECT "balanceAfter",
             sum(delta) OVER (
               PARTITION BY "userId", wallet
               ORDER BY "createdAt", id
               ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
             ) AS running
      FROM "LedgerEntry"
    ) s WHERE s."balanceAfter" <> s.running
  `);
  return Number(rows[0]?.count ?? 0);
}
