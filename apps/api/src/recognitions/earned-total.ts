import { toJalali, type LeaderboardRange } from '@kudora/shared';

import { seasonWindow } from './season-window.js';
import { jalaliMonthBounds, jalaliMonthStart } from '../common/time/company-time.js';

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
 * Opening and closing instants of a Jalali YEAR, in company time.
 *
 * A year ends exactly where the next begins, like the month bounds it is built
 * from: subtracting a second to make it "23:59:59" leaves a one-second hole for
 * a recognition to fall into and be counted by neither year.
 */
export function jalaliYearBounds(
  year: number,
  timeZone: string,
): { opensAt: Date; closesAt: Date } {
  return {
    opensAt: jalaliMonthStart(year, 1, timeZone),
    closesAt: jalaliMonthStart(year + 1, 1, timeZone),
  };
}

export interface CountedOptions {
  /**
   * Which window. Defaults to the season, because that is what every "this
   * season" figure on a profile and in the sidebar means — only the leaderboard
   * asks for anything else.
   */
  range?: LeaderboardRange;
  /**
   * The company timezone, required for `month` and `year`.
   *
   * A Jalali boundary is placed at local midnight, and the allowance period is
   * already opened on exactly this boundary. A board that used a different zone
   * would put "this month" a few hours out of step with the allowance it ranks
   * people's giving against.
   */
  timeZone?: string;
  /** Overridable so a test can ask for a month that is not the one it runs in. */
  instant?: Date;
}

/**
 * The recognitions a figure counts, over the window it counts them in.
 *
 * Private ones INCLUDED, deliberately and by request: "private" is about who can
 * read the story, not about whether the coins are real. Withdrawn ones excluded —
 * a recognition a moderator removed is not appreciation somebody still holds.
 */
export async function countedRecognitions(
  prisma: PrismaService,
  options: CountedOptions = {},
): Promise<Prisma.RecognitionWhereInput> {
  const range = options.range ?? 'season';

  if (range === 'season') {
    // A deployment with no Season gets all-time, which is what it already got.
    return { deletedAt: null, ...(await seasonWindow(prisma)) };
  }

  if (options.timeZone === undefined) {
    // Loud rather than silently Gregorian or silently UTC: a window off by a few
    // hours is a board that disagrees with the allowance period and with itself
    // across a month boundary, and nothing about the numbers would look wrong.
    throw new Error(`A ${range} leaderboard window needs the company timezone`);
  }

  const today = toJalali(options.instant ?? new Date());
  const { opensAt, closesAt } =
    range === 'month'
      ? jalaliMonthBounds(today.year, today.month, options.timeZone)
      : jalaliYearBounds(today.year, options.timeZone);

  return { deletedAt: null, createdAt: { gte: opensAt, lt: closesAt } };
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
