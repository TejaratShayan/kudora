/**
 * Jalali (Shamsi) calendar arithmetic for date ENTRY.
 *
 * Reading dates was never the problem: `formatDate` has always rendered them
 * through `fa-IR-u-ca-persian`, so an employee in Tehran reads Shamsi. Entering
 * them was — a native `<input type="date">` renders whatever calendar the
 * browser's OS locale says, which in a Persian form meant `08/25/2026` sitting
 * under a Persian label. There is no attribute that fixes that; the control has
 * to be replaced, and a replacement needs real conversion in both directions.
 *
 * ── Why Intl is the authority, and not a leap-year rule of my own ────────────
 *
 * The Jalali leap cycle is 33 years with irregular breaks, and every hand-rolled
 * implementation of it is one off-by-one away from putting Nowruz on the wrong
 * day for a decade. Rather than encode that, this converts Gregorian → Jalali
 * with `Intl` (which carries ICU's tables) and inverts it by SEARCH: guess a
 * date, ask Intl what Jalali date it is, step by the difference, repeat. Two or
 * three iterations, and the calendar rules stay in the one place that is
 * maintained by people who do that for a living.
 */

export interface JalaliParts {
  year: number;
  /** 1–12. */
  month: number;
  day: number;
}

/**
 * Latin digits deliberately: this is arithmetic, not display. `fa-IR` would
 * return `۱۴۰۵` and `Number('۱۴۰۵')` is NaN — which fails silently as a date one
 * millennium in the past.
 */
const PARTS_FORMAT = new Intl.DateTimeFormat('en-u-ca-persian-nu-latn', {
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  timeZone: 'Asia/Tehran',
});

export const JALALI_MONTHS: readonly string[] = [
  'فروردین',
  'اردیبهشت',
  'خرداد',
  'تیر',
  'مرداد',
  'شهریور',
  'مهر',
  'آبان',
  'آذر',
  'دی',
  'بهمن',
  'اسفند',
];

export function toJalali(date: Date): JalaliParts {
  const parts = PARTS_FORMAT.formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes): number => {
    const value = parts.find((p) => p.type === type)?.value ?? '';
    // The era suffix ("1405 AP") rides along on some ICU builds.
    return Number.parseInt(value.replace(/[^\d-]/g, ''), 10);
  };
  return { year: read('year'), month: read('month'), day: read('day') };
}

/**
 * Day of the Jalali year, 1-based.
 *
 * The first six months are 31 days and the next five are 30, always — only
 * Esfand varies, and it is last, so this needs no leap-year knowledge at all.
 */
function dayOfYear({ month, day }: Pick<JalaliParts, 'month' | 'day'>): number {
  return month <= 6 ? (month - 1) * 31 + day : 186 + (month - 7) * 30 + day;
}

const DAY_MS = 86_400_000;

/**
 * Jalali → Gregorian, by convergent search.
 *
 * Seeded at 21 March of `year + 621`, which is Nowruz to within a day or two,
 * then corrected by the difference Intl reports. The loop is bounded: a bug here
 * must fail visibly rather than spin.
 */
export function fromJalali(parts: JalaliParts): Date {
  let guess = new Date(Date.UTC(parts.year + 621, 2, 21, 12));

  for (let i = 0; i < 8; i++) {
    const current = toJalali(guess);
    if (
      current.year === parts.year &&
      current.month === parts.month &&
      current.day === parts.day
    ) {
      return startOfDay(guess);
    }
    const delta =
      (parts.year - current.year) * 365 + (dayOfYear(parts) - dayOfYear(current));
    if (delta === 0) {
      // Same day-of-year in different years, or a rounding stall: nudge and retry.
      guess = new Date(guess.getTime() + (parts.year > current.year ? DAY_MS : -DAY_MS));
    } else {
      guess = new Date(guess.getTime() + delta * DAY_MS);
    }
  }
  return startOfDay(guess);
}

/** Midday UTC, so a timezone shift either way cannot land on the previous day. */
function startOfDay(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 12, 0, 0),
  );
}

/** How many days Esfand has this year — 29, or 30 in a leap year. */
export function jalaliMonthLength(year: number, month: number): number {
  if (month <= 6) return 31;
  if (month <= 11) return 30;
  // Esfand: ask the calendar rather than assert a rule. If 30 Esfand converts
  // back to 30 Esfand, the year is long.
  return toJalali(fromJalali({ year, month: 12, day: 30 })).day === 30 ? 30 : 29;
}

/** Clamps a day to the month it is being moved into, so 31 → 30 rather than rolling over. */
export function clampJalaliDay(parts: JalaliParts): JalaliParts {
  const max = jalaliMonthLength(parts.year, parts.month);
  return { ...parts, day: Math.min(Math.max(1, parts.day), max) };
}

/* ── Gregorian, for the English locale ───────────────────────────────────── */

export const GREGORIAN_MONTHS: readonly string[] = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export function toGregorian(date: Date): JalaliParts {
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

export function fromGregorian(parts: JalaliParts): Date {
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day, 12));
}

export function gregorianMonthLength(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}


/**
 * Whole days left in the Jalali month containing `instant`, NOT counting today.
 *
 * On 20 Mordad this is 11: Mordad has 31 days and the 21st through the 31st are
 * what remains. Today is excluded because somebody reading "11 days left" is
 * asking how long they have to act, and today is the day they are already in.
 *
 * This is the allowance period's own rule, and it lives here so the wallet card
 * and the server compute it from one definition rather than two that agree until
 * one of them is edited.
 */
export function daysLeftInJalaliMonth(instant: Date = new Date()): number {
  const today = toJalali(instant);
  return Math.max(0, jalaliMonthLength(today.year, today.month) - today.day);
}
