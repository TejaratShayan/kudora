/**
 * Birthday and work-anniversary rules (feature 7).
 *
 * These decide when the company CREATES coins from nothing, which makes them the
 * most dangerous pure functions in the codebase. Peer recognition only moves coins
 * that already exist in someone's allowance; a bug here mints currency.
 *
 * Three properties the implementation is built around:
 *
 *  1. **Company time decides the day.** "Today" is a calendar date in
 *     COMPANY_TIMEZONE, never a UTC instant and never the server's clock. The
 *     database runs in UTC deliberately, and a +03:30 offset already caused one real
 *     bug in this codebase (café vouchers appearing to expire before they were
 *     issued), so every date question here goes through `localCalendarDate`.
 *
 *  2. **Grants land in the EARNED wallet.** The giving allowance is spend-only and
 *     expires monthly; a gift from the company that quietly expired would be worse
 *     than no gift. It also must not become giving power, or the anti-trading cap
 *     could be sidestepped by a well-timed birthday.
 *
 *  3. **Idempotency is structural, not procedural.** These functions produce the
 *     `periodKey` that `SystemGrant`'s unique constraint uses. The job never decides
 *     "have I already paid this person?" by looking — it tries to insert and loses
 *     the race if it has.
 */

export const CELEBRATION_DEFAULTS = {
  enabled: true,
  /** Kudos gifted on a birthday. */
  birthdayGrantAmount: 100,
  /** Anniversary payment is base + perYear × years, unless the year table overrides. */
  anniversaryBaseAmount: 100,
  anniversaryPerYearAmount: 25,
  /**
   * Milestone overrides keyed by years of service, e.g. `{ "5": 1000, "10": 2500 }`.
   * An entry wins outright over the formula.
   */
  anniversaryYearTable: {} as Record<string, number>,
} as const;

export interface CalendarDate {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
}

/**
 * The calendar date at `instant` as seen in `timeZone`.
 *
 * Uses Intl rather than date arithmetic so DST and offset changes are the platform's
 * problem, not ours. Asia/Tehran abolished DST in 2022, but hard-coding that
 * assumption would silently break the day another deployment picks a zone that has it.
 */
export function localCalendarDate(instant: Date, timeZone: string): CalendarDate {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);

  const get = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((p) => p.type === type)?.value ?? '0');

  return { year: get('year'), month: get('month'), day: get('day') };
}

/**
 * Admin correction wins over the directory value, always.
 *
 * The live directory is incomplete and partly wrong, and an admin who fixes someone's
 * birthday must not have it reverted by the 02:00 sync. Sync writes only the
 * directory column; this is the read side of that split.
 */
export function effectiveDate(directory: Date | null, override: Date | null): Date | null {
  return override ?? directory ?? null;
}

/** Is `instant` the person's birthday, in company time? */
export function isBirthdayOn(
  birthday: Date | null,
  instant: Date,
  timeZone: string,
): boolean {
  if (birthday === null) return false;

  // The stored birthday is a DATE column with no meaningful time or zone, so it is
  // read in UTC. Reading it in company time would shift 1 March back to 28 February.
  const bMonth = birthday.getUTCMonth() + 1;
  const bDay = birthday.getUTCDate();
  const today = localCalendarDate(instant, timeZone);

  if (bMonth === today.month && bDay === today.day) return true;

  // Leaplings: 29 February exists in one year out of four. Celebrate on 28 February
  // in common years — and only then, so a leap year does not pay them twice.
  if (bMonth === 2 && bDay === 29 && today.month === 2 && today.day === 28) {
    return !isLeapYear(today.year);
  }

  return false;
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * Whole years of service completed as at `instant`, in company time.
 * 0 on the day someone joins, and 0 for a start date in the future.
 */
export function yearsOfServiceOn(
  joinedAt: Date | null,
  instant: Date,
  timeZone: string,
): number {
  if (joinedAt === null) return 0;

  const start = localCalendarDate(joinedAt, timeZone);
  const now = localCalendarDate(instant, timeZone);

  let years = now.year - start.year;
  const beforeAnniversary =
    now.month < start.month || (now.month === start.month && now.day < start.day);
  if (beforeAnniversary) years -= 1;

  return years > 0 ? years : 0;
}

/** Is `instant` a work anniversary (year 1 or later), in company time? */
export function isAnniversaryOn(
  joinedAt: Date | null,
  instant: Date,
  timeZone: string,
): boolean {
  if (joinedAt === null) return false;

  const start = localCalendarDate(joinedAt, timeZone);
  const today = localCalendarDate(instant, timeZone);
  if (start.month !== today.month || start.day !== today.day) return false;

  return yearsOfServiceOn(joinedAt, instant, timeZone) >= 1;
}

export interface AnniversaryGrantConfig {
  baseAmount: number;
  perYearAmount: number;
  /** Milestone overrides keyed by years of service, as strings. */
  yearTable: Record<string, number>;
}

/**
 * Kudos for an anniversary. A year-table entry wins outright; otherwise
 * base + perYear × years.
 *
 * Always a non-negative integer: misconfiguration should pay nothing, never a
 * negative amount (which would debit a wallet the company meant to credit) and never
 * a fraction (Kudos are whole Int by rule).
 */
export function anniversaryGrantAmount(
  yearsOfService: number,
  config: AnniversaryGrantConfig,
): number {
  if (yearsOfService < 1) return 0;

  const override = config.yearTable[String(yearsOfService)];
  const amount =
    override !== undefined
      ? override
      : config.baseAmount + config.perYearAmount * yearsOfService;

  return Math.max(0, Math.trunc(amount));
}

export function birthdayGrantAmount(configuredAmount: number): number {
  return Math.max(0, Math.trunc(configuredAmount));
}

/**
 * Idempotency keys. These are the `periodKey` half of
 * `SystemGrant @@unique([userId, kind, periodKey])`, i.e. the unit of "once".
 */

/** A birthday happens once per calendar year, in company time. */
export function birthdayPeriodKey(instant: Date, timeZone: string): string {
  return String(localCalendarDate(instant, timeZone).year);
}

/**
 * An anniversary happens once per MILESTONE, not once per calendar year.
 *
 * Keying by years of service rather than by year means a correction to someone's
 * start date cannot silently re-pay a milestone they already received, and the 5th
 * and 6th anniversaries can never collide.
 */
export function anniversaryPeriodKey(yearsOfService: number): string {
  return `y${yearsOfService}`;
}
