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

export interface ProrationInput {
  /** Full monthly allowance, in whole Kudos. */
  readonly fullAmount: number;
  /** When the person became eligible — their AD `whenCreated`, or first sight. */
  readonly joinedAt: Date;
  readonly periodYear: number;
  /** 1-12. */
  readonly periodMonth: number;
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
  timeZone,
}: ProrationInput): number {
  if (fullAmount <= 0) return 0;

  const joined = zonedParts(joinedAt, timeZone);
  const total = daysInMonth(periodYear, periodMonth);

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

/** The calendar month that contains `instant` in the company timezone. */
export function currentPeriodKey(instant: Date, timeZone: string): { year: number; month: number } {
  const p = zonedParts(instant, timeZone);
  return { year: p.year, month: p.month };
}
