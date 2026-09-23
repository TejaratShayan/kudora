import { seasonWindow } from './season-window.js';

import type { PrismaService } from '../prisma/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';

/**
 * What "earned" means, in one place, for every screen that says it.
 *
 * ── Why this exists, after `season-window.ts` already did ────────────────────
 *
 * That file fixed the DATE bound and left two other halves of the same sum
 * spread across three files: which recognitions count, and how much each one is
 * worth to the person who received it. Both had already drifted.
 *
 *   - The leaderboard counted recognitions with `deletedAt` set; the profile and
 *     the wall did not. Nothing soft-deletes a recognition TODAY, so the board
 *     has never actually shown a withdrawn one — it was a bug waiting for the
 *     first moderator to use the feature the column exists for.
 *
 *   - The arithmetic `amount + bonusAmount − forfeitedAmount` was written out
 *     by hand in both, each with its own paragraph explaining it, having been
 *     corrected twice: once for the multiplier top-up the board was dropping
 *     (730 in the card, 620 on the board) and once for the pair-cap forfeit it
 *     was then counting (the board reading higher than the wallet).
 *
 * Three surfaces now share both: the leaderboard, a profile, and the balances
 * card in the sidebar. They are the figures people compare with each other, and
 * "these two numbers disagree" has been reported three times.
 */

/**
 * The recognitions a season figure counts.
 *
 * Private ones INCLUDED, deliberately and by request: "private" is about who can
 * read the story, not about whether the coins are real. Withdrawn ones excluded —
 * a recognition a moderator removed is not appreciation somebody still holds.
 */
export async function countedRecognitions(
  prisma: PrismaService,
): Promise<Prisma.RecognitionWhereInput> {
  return { deletedAt: null, ...(await seasonWindow(prisma)) };
}

/**
 * What the RECEIVER was credited with — which is what their wallet was credited
 * with, by the same expression, in `recognitions.service.ts`.
 *
 * Face value, plus the tag multiplier's top-up (paid by the company pool, and
 * the whole point of having multipliers), minus whatever the per-colleague cap
 * took back out again. Anything else is what the recognition was WORTH rather
 * than what arrived.
 *
 * The SENDER's side is `amount` alone: they funded the face value and the pool
 * funded the rest, so crediting them with the top-up would rank them for
 * generosity they did not pay for.
 */
export function creditedTo(row: {
  amount: number;
  bonusAmount: number;
  forfeitedAmount: number;
}): number {
  return row.amount + row.bonusAmount - row.forfeitedAmount;
}

/** The columns `creditedTo` needs, for a `select` or an `_sum`. */
export const CREDITED_COLUMNS = {
  amount: true,
  bonusAmount: true,
  forfeitedAmount: true,
} as const;

/**
 * One person's season total, for the balances card.
 *
 * Deliberately the same three columns and the same arithmetic as the board, so
 * the sidebar figure and the row on the leaderboard are the same number rather
 * than two numbers that ought to agree.
 */
export async function earnedThisSeason(prisma: PrismaService, userId: string): Promise<number> {
  const received = await prisma.db.recognition.aggregate({
    where: { receiverId: userId, ...(await countedRecognitions(prisma)) },
    _sum: CREDITED_COLUMNS,
  });
  return creditedTo({
    amount: received._sum.amount ?? 0,
    bonusAmount: received._sum.bonusAmount ?? 0,
    forfeitedAmount: received._sum.forfeitedAmount ?? 0,
  });
}
