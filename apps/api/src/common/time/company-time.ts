/**
 * Company-timezone arithmetic.
 *
 * Postgres runs in UTC deliberately — every timestamp column is `timestamptz` and
 * every instant stored is an instant. COMPANY_TIMEZONE is a business-rule and
 * presentation concern that lives here, in application code, and nowhere else.
 *
 * Concretely: an allowance period opens at 00:00 Asia/Tehran, not at 00:00 UTC, and
 * "how many days are left in the month" is a question about Tehran's calendar. Get
 * that wrong and joiners on the 1st or the 31st are granted the wrong allowance,
 * twice a year by an hour of DST and permanently by 3.5 hours of offset.
 *
 * No date library: `Intl.DateTimeFormat` already carries the full IANA database in
 * Node 24, and the operations needed here are small enough to be exact.
 */

import { fromJalali, jalaliMonthLength, toJalali } from '@kudora/shared';

export interface ZonedDateParts {
  readonly year: number;
  /** 1-12, unlike `Date#getMonth`. */
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

const partsFormatter = (timeZone: string): Intl.DateTimeFormat =>
  new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

/** Formatters are expensive to build and are reused across every request. */
const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  const cached = formatterCache.get(timeZone);
  if (cached) return cached;
  const created = partsFormatter(timeZone);
  formatterCache.set(timeZone, created);
  return created;
}

export function zonedParts(instant: Date, timeZone: string): ZonedDateParts {
  const parts = formatterFor(timeZone).formatToParts(instant);
  const read = (type: Intl.DateTimeFormatPartTypes): number => {
    const found = parts.find((p) => p.type === type)?.value;
    return found === undefined ? 0 : Number(found);
  };
  // `hourCycle: h23` still renders midnight as "24" in some ICU versions.
  const hour = read('hour') % 24;
  return {
    year: read('year'),
    month: read('month'),
    day: read('day'),
    hour,
    minute: read('minute'),
    second: read('second'),
  };
}

/** "2026-08-05" in the company timezone — the key used for per-day limits. */
export function dayKey(instant: Date, timeZone: string): string {
  const p = zonedParts(instant, timeZone);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/** "2026-Q3" in the company timezone — the key used for per-quarter caps. */
export function quarterKey(instant: Date, timeZone: string): string {
  const p = zonedParts(instant, timeZone);
  return `${p.year}-Q${Math.floor((p.month - 1) / 3) + 1}`;
}

/** Days in a given calendar month. Proleptic Gregorian, which is what AD uses too. */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/* ── The allowance month is the JALALI month ──────────────────────────────────
 *
 * `AllowancePeriod.year` and `.month` used to be Gregorian, so the monthly
 * giving allowance reset on the 1st of January, February and so on. Nobody here
 * works to that calendar: the company runs on Shamsi, every date in the product
 * is displayed in Shamsi, and "this month" to an employee in Tehran means
 * Mordad — not the fortnight of August that happens to overlap it.
 *
 * The columns are plain integers, so this needed no migration. What it needed
 * was for every function that decides which period an instant belongs to, how
 * long that period is, and when it opens and closes, to agree on which calendar
 * it is counting in.
 * ─────────────────────────────────────────────────────────────────────────── */

/**
 * The UTC instant of local midnight on a given Gregorian day.
 *
 * Guess UTC midnight, ask the zone what wall-clock time that was, and shift by
 * the difference. Asia/Tehran has had no DST since 2022, but this is written to
 * survive a zone that does rather than to assume one that does not.
 */
function zonedMidnightUtc(year: number, month: number, day: number, timeZone: string): Date {
  const guess = Date.UTC(year, month - 1, day, 0, 0, 0);
  const wall = zonedParts(new Date(guess), timeZone);
  const wallAsUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  return new Date(guess - (wallAsUtc - guess));
}

/**
 * The first instant of the local day containing `instant`.
 *
 * What "today" has to mean for a per-day limit. A rolling 24 hours is a
 * different rule wearing the same words: it tells somebody who sent their
 * fifteenth at 18:00 that they cannot send at 09:00 the next morning, which is
 * not what "15 a day" says to anyone reading it.
 */
export function startOfLocalDay(instant: Date, timeZone: string): Date {
  const p = zonedParts(instant, timeZone);
  return zonedMidnightUtc(p.year, p.month, p.day, timeZone);
}

/** First instant of a Jalali month, in the company timezone. */
export function jalaliMonthStart(year: number, month: number, timeZone: string): Date {
  const g = fromJalali({ year, month, day: 1 });
  return zonedMidnightUtc(g.getUTCFullYear(), g.getUTCMonth() + 1, g.getUTCDate(), timeZone);
}

/** Opening and closing instants of a Jalali month. Closes when the next opens. */
export function jalaliMonthBounds(
  year: number,
  month: number,
  timeZone: string,
): { opensAt: Date; closesAt: Date } {
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  return {
    opensAt: jalaliMonthStart(year, month, timeZone),
    // A period ends exactly where the next begins. Subtracting a second to make
    // it "23:59:59" leaves a one-second hole that a send can fall into.
    closesAt: jalaliMonthStart(nextYear, nextMonth, timeZone),
  };
}

/** Days in a Jalali month: 31, 30, or 29/30 for Esfand. */
export function daysInJalaliMonth(year: number, month: number): number {
  return jalaliMonthLength(year, month);
}

export interface ProrationInput {
  /** Full monthly allowance, in whole Kudos. */
  readonly fullAmount: number;
  /** When the person became eligible — their AD `whenCreated`, or first sight. */
  readonly joinedAt: Date;
  readonly periodYear: number;
  /** 1-12. */
  readonly periodMonth: number;
  /**
   * Kept on the input though the body no longer reads it: `toJalali` already
   * resolves the date in Tehran, which is the only zone a Jalali date means
   * anything in. Every call site still passes the company zone, so the day this
   * has to honour another one, nothing above here changes.
   */
  readonly timeZone: string;
}

/**
 * A joiner's allowance for the month they arrive in.
 *
 * Rules, all deliberate:
 *   - joining on the 1st gives the full amount, not `1/31` less
 *   - joining on the last day still gives one day's worth, never zero: a new hire
 *     whose first act is being told they have nothing to give is a bad first day
 *   - joining before the period gives the full amount (they are not a joiner)
 *   - the result is a whole number of Kudos. Money is Int; there are no fractions
 *     of a Kudo anywhere in this system.
 *
 * Rounding is half-up, matching `applyMultiplier` in @kudora/shared, so the two
 * places that turn a ratio into coins round the same way.
 */
export function proratedAllowance({
  fullAmount,
  joinedAt,
  periodYear,
  periodMonth,
}: ProrationInput): number {
  if (fullAmount <= 0) return 0;

  // Both sides in the same calendar, or the comparison below is meaningless:
  // the period is a Jalali month, so the joining date has to be read as one.
  const joined = toJalali(joinedAt);
  const total = daysInJalaliMonth(periodYear, periodMonth);

  // Joined before this period: a normal member, full allowance.
  if (joined.year < periodYear || (joined.year === periodYear && joined.month < periodMonth)) {
    return fullAmount;
  }
  // Joined after this period ends: nothing yet.
  if (joined.year > periodYear || (joined.year === periodYear && joined.month > periodMonth)) {
    return 0;
  }

  const remainingDays = Math.min(total, Math.max(1, total - joined.day + 1));
  const prorated = Math.floor((fullAmount * remainingDays) / total + 0.5);
  return Math.min(fullAmount, Math.max(1, prorated));
}

/**
 * The allowance period containing `instant` — a JALALI year and month.
 *
 * `timeZone` is unused because `toJalali` already reads the date in Tehran,
 * which is the only zone a Jalali date is ever meaningful in. It stays in the
 * signature so every caller keeps passing the company zone and the day this
 * needs to honour a different one, nothing has to change at the call sites.
 */
export function currentPeriodKey(
  instant: Date,
  _timeZone: string,
): { year: number; month: number } {
  const p = toJalali(instant);
  return { year: p.year, month: p.month };
}

/**
 * Whole days left in the current allowance period, NOT counting today.
 *
 * On 20 Mordad this is 11, because Mordad has 31 days and the 21st through the
 * 31st are what is left. Today is excluded on purpose: somebody reading "11 days
 * left" is asking how long they have to act, and today is the day they are
 * already in.
 *
 * NOTE that `proratedAllowance` counts the other way — INCLUSIVELY — and that is
 * not an inconsistency to be tidied away. A joiner arriving on the 20th can give
 * on the 20th, so their share is 12/31 of the month. The two functions answer
 * different questions: "how long do I have" and "how much of this month did you
 * get". Making either match the other would break the one that changed.
 */
export function daysUntilPeriodClose(instant: Date, timeZone: string): number {
  const { year, month } = currentPeriodKey(instant, timeZone);
  const today = toJalali(instant);
  return Math.max(0, daysInJalaliMonth(year, month) - today.day);
}
