/**
 * The windows a leaderboard can be read over.
 *
 * ── Why three, and why these three ───────────────────────────────────────────
 *
 * The board had exactly one: the active season, or — on a deployment that has
 * never created a Season row — all time, under a heading that said "this
 * season" either way. One window answers one question, and people were asking
 * three:
 *
 *   month   what is happening now, and the only one that moves week to week.
 *           It is also the ALLOWANCE period, so "most generous this month" is
 *           the one board where the number somebody gave and the allowance they
 *           were given describe the same span.
 *   year    the span an annual award is decided over.
 *   season  whatever the company has declared a season to be, which is the only
 *           one of the three that is a configured fact rather than a calendar
 *           one.
 *
 * ── Jalali, not Gregorian ────────────────────────────────────────────────────
 *
 * "This month" is Mordad, not August, and "this year" is 1405, not 2026. The
 * allowance period is already a Jalali month and the rollover already opens on
 * the first of one — a board that split the year in January would disagree with
 * every other period boundary in the product.
 *
 * Shared so the tab strip, the query parameter and the server's window are one
 * list rather than three that agree until somebody adds a fourth.
 */
export const LEADERBOARD_RANGES = ['month', 'year', 'season'] as const;

export type LeaderboardRange = (typeof LEADERBOARD_RANGES)[number];

/**
 * The default, and it is deliberately not the narrowest.
 *
 * A season is what this board has always shown and what its heading has always
 * claimed; changing which window an unparameterised request means would silently
 * re-scope every existing link to it.
 */
export const DEFAULT_LEADERBOARD_RANGE: LeaderboardRange = 'season';

/** Narrows an untrusted string — a query parameter, a stored tab — to a range. */
export function toLeaderboardRange(value: unknown): LeaderboardRange {
  return LEADERBOARD_RANGES.includes(value as LeaderboardRange)
    ? (value as LeaderboardRange)
    : DEFAULT_LEADERBOARD_RANGE;
}
