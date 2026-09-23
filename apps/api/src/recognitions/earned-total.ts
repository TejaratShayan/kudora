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
 *
 * ── The amounts come from the LEDGER ─────────────────────────────────────────
 *
 * The totals used to be summed from `Recognition`'s own columns — `amount`,
 * `bonusAmount`, `forfeitedAmount` — which are a copy of what the send path
 * posted to the ledger, written in the same transaction. A copy agrees with its
 * original until something corrects the original: a refund of a pair-cap
 * forfeit is an ADMIN_ADJUST in the ledger, and a board reading the columns
 * would never see it. There is one source of truth for coins and it is the
 * append-only ledger, so the totals read it.
 *
 * `Recognition` still decides WHICH entries count and WHEN: an entry counts if
 * it references a recognition that has not been withdrawn, and it lands in the
 * window of that recognition's `createdAt`. So a refund posted on 1 Mehr for a
 * recognition sent on 31 Shahrivar corrects Shahrivar — it is a correction to
 * that recognition, not new appreciation in a new month.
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
 * The ledger entry types that make up what a recognition CREDITED its receiver:
 * the face value, the multiplier's top-up, minus what the pair cap clawed back,
 * plus any administrator correction posted against that recognition (a refund
 * of a forfeit is exactly that). Celebration grants, redemptions and refunds of
 * redemptions are coins but not appreciation, and none of them references a
 * recognition — so none of them can reach this sum.
 */
export const EARNED_TYPES = ['RECEIVE', 'BONUS', 'PAIR_CAP_FORFEIT', 'ADMIN_ADJUST'] as const;

/** The date bounds a window resolves to; `null` on a side means unbounded. */
export interface WindowBounds {
  from: Date | null;
  to: Date | null;
}

/**
 * The window as instants, for the ledger query — the same resolution as
 * `countedRecognitions`, which it reads, so the two cannot disagree about when a
 * month starts.
 */
export async function windowBounds(
  prisma: PrismaService,
  options: CountedOptions = {},
): Promise<WindowBounds> {
  const where = await countedRecognitions(prisma, options);
  const createdAt = where.createdAt as { gte?: Date; lt?: Date } | undefined;
  return { from: createdAt?.gte ?? null, to: createdAt?.lt ?? null };
}

export interface LedgerTotals {
  /** Credited by recognitions received, from the EARNED wallet's ledger. */
  earned: number;
  /** Paid for recognitions sent, from the GIVING wallet's ledger. */
  given: number;
}

/**
 * Everybody's received and given totals over a window, from the ledger, in one
 * grouped query.
 *
 * The join is on `r.id::text = l."refId"` rather than the other way round:
 * `refId` holds ids of several kinds, and casting it to uuid would fail on the
 * first one that is not — Postgres does not promise to apply the `refType`
 * filter first. Served by `LedgerEntry(refType, refId)`.
 */
export async function ledgerTotals(
  prisma: PrismaService,
  bounds: WindowBounds,
  userIds?: readonly string[],
): Promise<Map<string, LedgerTotals>> {
  const rows = await prisma.db.$queryRaw<{ userId: string; earned: number; given: number }[]>`
    SELECT l."userId" AS "userId",
      COALESCE(SUM(l.delta) FILTER (
        WHERE l.wallet = 'EARNED' AND l.type::text = ANY(${[...EARNED_TYPES]}::text[])
      ), 0)::int AS earned,
      COALESCE(-SUM(l.delta) FILTER (
        WHERE l.wallet = 'GIVING' AND l.type::text = 'SEND'
      ), 0)::int AS given
    FROM "LedgerEntry" l
    JOIN "Recognition" r ON r.id::text = l."refId"
    WHERE l."refType" = 'Recognition'
      AND r."deletedAt" IS NULL
      AND (${bounds.from}::timestamptz IS NULL OR r."createdAt" >= ${bounds.from}::timestamptz)
      AND (${bounds.to}::timestamptz IS NULL OR r."createdAt" < ${bounds.to}::timestamptz)
      AND (${userIds === undefined}::boolean OR l."userId" = ANY(${userIds ?? []}::uuid[]))
    GROUP BY l."userId"
  `;
  return new Map(rows.map((row) => [row.userId, { earned: row.earned, given: row.given }]));
}

/** One person's totals, zero rather than absent when they have none. */
export async function ledgerTotalsFor(
  prisma: PrismaService,
  userId: string,
  options: CountedOptions = {},
): Promise<LedgerTotals> {
  const totals = await ledgerTotals(prisma, await windowBounds(prisma, options), [userId]);
  return totals.get(userId) ?? { earned: 0, given: 0 };
}

/**
 * One person's season total, for the balances card — the same query the board
 * runs, so the sidebar figure and the row on the leaderboard are one number.
 */
export async function earnedThisSeason(prisma: PrismaService, userId: string): Promise<number> {
  return (await ledgerTotalsFor(prisma, userId)).earned;
}
