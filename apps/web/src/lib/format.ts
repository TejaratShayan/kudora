import { KUDO_SYMBOL, type Locale } from '@kudora/shared';

/**
 * Number and date formatting.
 *
 * Two rules from DESIGN.md drive everything here:
 *   §6  numerals follow the locale (`fa` gets Persian digits) but tabular
 *       alignment is preserved in both;
 *   §2  the tabular face for Latin is IBM Plex Mono, and for Persian it is
 *       Vazirmatn with `tnum` — Plex Mono has no Persian digits at all, so the
 *       numeric font is a per-locale decision, not a per-element one. That is
 *       what `numericFontClass` exists for; it is the only place in the app
 *       that branches font family on locale.
 */

const cache = new Map<string, Intl.NumberFormat>();

function nf(locale: Locale, options?: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `${locale}:${JSON.stringify(options ?? {})}`;
  let f = cache.get(key);
  if (!f) {
    // fa-IR gives Persian (arabext) digits and the Persian group separator.
    f = new Intl.NumberFormat(locale === 'fa' ? 'fa-IR' : 'en-US', options);
    cache.set(key, f);
  }
  return f;
}

export function formatNumber(
  value: number,
  locale: Locale,
  options?: Intl.NumberFormatOptions,
): string {
  return nf(locale, options).format(value);
}

/**
 * A YEAR, in the reader's digits and without a thousands separator.
 *
 * `formatNumber(1405, 'fa')` is "۱٬۴۰۵" — correct for a quantity and wrong for a
 * year, which is a label rather than an amount. The calendar header and the year
 * field have to agree, and the field is a raw `<input type="number">` that can
 * never group.
 */
export function formatYear(value: number, locale: Locale): string {
  return formatNumber(value, locale, { useGrouping: false });
}

/**
 * `340ᵏ` / `۳۴۰ᵏ`. The symbol is a trailing modifier letter, so in RTL the
 * result must be isolated — every render site wraps it in <bdi> (see <Amount>).
 */
export function formatKudos(value: number, locale: Locale): string {
  return `${formatNumber(value, locale)}${KUDO_SYMBOL}`;
}

/** Signed, for ledger rows and leaderboard deltas. */
export function formatDelta(value: number, locale: Locale): string {
  const sign = value > 0 ? '+' : value < 0 ? '−' : '';
  return `${sign}${formatNumber(Math.abs(value), locale)}${KUDO_SYMBOL}`;
}

/**
 * Money, in Toman.
 *
 * Grouped in the locale's own digits and labelled, because a bare seven-digit
 * number beside a Kudos figure is unreadable — the whole point of the payout
 * screen is that the two are different units. No decimals: Toman amounts here
 * are whole by construction (see `coinsToToman`), and a stray ".00" would
 * suggest a precision the bank transfer does not have.
 */
export function formatToman(value: number, locale: Locale): string {
  const amount = formatNumber(Math.round(value), locale);
  return locale === 'fa' ? `${amount} تومان` : `${amount} Toman`;
}

export function formatPercent(value: number, locale: Locale): string {
  return nf(locale, { style: 'percent', maximumFractionDigits: 0 }).format(value);
}

/**
 * The numeric FACE. Latin -> JetBrains Mono. Persian -> whatever the tree is
 * already set in (Vazirmatn), with tabular figures.
 *
 * The Persian branch deliberately sets NO family. JetBrains Mono contains no
 * Persian digits, so naming a family here would have to name Vazirmatn — and
 * `--font-body` is Figtree, so `font-body` would silently render every Persian
 * balance in the Latin face and fall back to the OS for the digits. Inheriting
 * is the only correct answer, because `html[lang=fa]` has already made the whole
 * tree Vazirmatn.
 */
export function numericFontClass(locale: Locale): string {
  return locale === 'fa' ? 'tabular' : 'font-numeric tabular';
}

const rtfCache = new Map<Locale, Intl.RelativeTimeFormat>();

function rtf(locale: Locale): Intl.RelativeTimeFormat {
  let f = rtfCache.get(locale);
  if (!f) {
    f = new Intl.RelativeTimeFormat(locale === 'fa' ? 'fa-IR' : 'en-US', { numeric: 'auto' });
    rtfCache.set(locale, f);
  }
  return f;
}

const UNITS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 31_536_000_000],
  ['month', 2_592_000_000],
  ['week', 604_800_000],
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
];

/** "2h" reads as "2 hours ago" to a screen reader; both come from here. */
export function formatRelativeTime(iso: string, locale: Locale, now = Date.now()): string {
  const delta = new Date(iso).getTime() - now;
  const abs = Math.abs(delta);
  for (const [unit, ms] of UNITS) {
    if (abs >= ms) return rtf(locale).format(Math.round(delta / ms), unit);
  }
  return rtf(locale).format(Math.round(delta / 1000), 'second');
}

/**
 * Absolute timestamp for the `title`/`aria-label` behind a relative one.
 * Persian uses the Persian (Jalali) calendar — an employee in Tehran reads
 * dates in Shamsi, and showing them Gregorian would be a translation, not a
 * localisation.
 */
export function formatDateTime(iso: string, locale: Locale, timeZone = 'Asia/Tehran'): string {
  return new Intl.DateTimeFormat(locale === 'fa' ? 'fa-IR-u-ca-persian' : 'en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone,
  }).format(new Date(iso));
}

export function formatDate(iso: string, locale: Locale, timeZone = 'Asia/Tehran'): string {
  return new Intl.DateTimeFormat(locale === 'fa' ? 'fa-IR-u-ca-persian' : 'en-GB', {
    dateStyle: 'medium',
    timeZone,
  }).format(new Date(iso));
}

/** Whole days between now and an ISO instant, floored at 0. */
export function daysUntil(iso: string, now = Date.now()): number {
  return Math.max(0, Math.ceil((new Date(iso).getTime() - now) / 86_400_000));
}

/**
 * Persian (and Arabic-Indic) digits to Latin, so a typed number can be parsed.
 *
 * Needed because the numeric fields DISPLAY Persian digits under `fa`: without
 * this, retyping the value the box just showed you produces NaN. Both ranges are
 * covered — `۰`–`۹` (U+06F0) is what Persian keyboards emit, `٠`–`٩` (U+0660)
 * is what an Arabic one does, and a pasted number can be either.
 */
export function toLatinDigits(text: string): string {
  return text.replace(/[۰-۹٠-٩]/g, (digit) => {
    const code = digit.codePointAt(0) ?? 0;
    const base = code >= 0x06f0 ? 0x06f0 : 0x0660;
    return String(code - base);
  });
}

/**
 * The `dir` a text box should carry, given what is currently in it.
 *
 * ── Why `dir="auto"` alone is wrong on an input ──────────────────────────────
 *
 * `auto` resolves from the element's VALUE, and a placeholder is not a value. So
 * an empty box has no strong character to read, falls back to LTR, and renders a
 * Persian placeholder left-aligned inside a Persian form — which is the reported
 * bug, and it corrects itself the instant somebody types, making it look like a
 * flicker rather than a rule.
 *
 * Inheriting while empty is what fixes it: the box takes the page's direction,
 * so the placeholder sits where the rest of the form does. Once there is
 * content, `auto` takes over and the box follows what is actually being typed —
 * English in a Persian form aligns left, as it should.
 *
 * An explicit direction always wins. The bilingual editor puts an `ltr` box
 * beside an `rtl` one on purpose, and neither should ever follow its content.
 */
export function autoDir(value: string, explicit?: 'ltr' | 'rtl'): 'ltr' | 'rtl' | 'auto' | undefined {
  if (explicit !== undefined) return explicit;
  return value === '' ? undefined : 'auto';
}
