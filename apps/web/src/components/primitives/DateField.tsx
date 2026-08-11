import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { formatDate, numericFontClass } from '@/lib/format';
import {
  clampJalaliDay,
  fromGregorian,
  fromJalali,
  GREGORIAN_MONTHS,
  gregorianMonthLength,
  jalaliMonthLength,
  JALALI_MONTHS,
  toGregorian,
  toJalali,
  type JalaliParts,
} from '@kudora/shared';
import { useLocale } from '@/stores/ui';

/**
 * A date input that uses the reader's own calendar.
 *
 * ── Why this exists instead of `<input type="date">` ─────────────────────────
 *
 * The native control renders whichever calendar the browser and operating system
 * agree on, which for everyone here meant a Gregorian `08/25/2026` sitting under
 * a Persian label — in a product whose entire display layer had been rendering
 * Shamsi for months. There is no attribute, locale hint or CSS that changes it:
 * a Jalali picker means owning the control.
 *
 * ── Three fields, not a calendar grid ────────────────────────────────────────
 *
 * Deliberate. Every date this app collects is typed from something already
 * known — a survey window somebody agreed in a meeting, a birthday, a joining
 * date off an HR record. Nobody browses for those; they know the number. Three
 * fields are keyboard-first, need no popover positioning inside an RTL drawer,
 * and cannot trap focus. A grid would be prettier for "sometime next month",
 * which is not a question this product asks.
 *
 * The live preview underneath is the real safety net: it prints the chosen date
 * back in full, in the reader's calendar, so a mistyped year is visible before
 * it is saved rather than after somebody's survey closes in 1305.
 *
 * ── The wire format never changes ────────────────────────────────────────────
 *
 * `value` and `onChange` are always an ISO `YYYY-MM-DD` Gregorian day, because
 * that is what the API stores and what every other date in the codebase already
 * speaks. The calendar is a presentation choice, exactly like Persian digits —
 * it stops at the edge of this component.
 */
export function DateField({
  value,
  onChange,
  id,
  disabled = false,
  /** Sensible bounds; the year field is a free number, so it needs guarding. */
  minYear,
  maxYear,
}: {
  value: string;
  onChange: (isoDay: string) => void;
  id?: string;
  disabled?: boolean;
  minYear?: number;
  maxYear?: number;
}) {
  const { t } = useTranslation();
  const locale = useLocale();
  const mono = numericFontClass(locale);
  const jalali = locale === 'fa';

  const parsed = value === '' ? null : new Date(`${value}T12:00:00Z`);
  const valid = parsed !== null && !Number.isNaN(parsed.getTime());
  const today = new Date();
  const parts: JalaliParts = jalali
    ? toJalali(valid ? parsed : today)
    : toGregorian(valid ? parsed : today);

  const months = jalali ? JALALI_MONTHS : GREGORIAN_MONTHS;
  const daysInMonth = jalali
    ? jalaliMonthLength(parts.year, parts.month)
    : gregorianMonthLength(parts.year, parts.month);

  const yearFloor = minYear ?? (jalali ? 1300 : 1920);
  const yearCeiling = maxYear ?? (jalali ? 1500 : 2120);

  function emit(next: JalaliParts): void {
    // Clamped, never rolled over: typing 31 in a 30-day month must give the 30th,
    // not the 1st of the next one. A survey that opens a day later than the admin
    // typed is a bug nobody notices until it has happened.
    const safe = jalali
      ? clampJalaliDay(next)
      : { ...next, day: Math.min(next.day, gregorianMonthLength(next.year, next.month)) };
    const date = jalali ? fromJalali(safe) : fromGregorian(safe);
    onChange(date.toISOString().slice(0, 10));
  }

  return (
    <div>
      <div className="flex items-stretch gap-1.5">
        <select
          id={id}
          className={cn('field min-w-[4.5rem] px-2 py-2.5 text-lg', mono)}
          value={parts.day}
          disabled={disabled}
          aria-label={t('date.day')}
          onChange={(event) => emit({ ...parts, day: Number(event.target.value) })}
        >
          {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((day) => (
            <option key={day} value={day}>
              {day}
            </option>
          ))}
        </select>

        <select
          className="field flex-1 px-2 py-2.5 text-lg"
          value={parts.month}
          disabled={disabled}
          aria-label={t('date.month')}
          onChange={(event) => emit({ ...parts, month: Number(event.target.value) })}
        >
          {months.map((name, index) => (
            <option key={name} value={index + 1}>
              {name}
            </option>
          ))}
        </select>

        <input
          type="number"
          className={cn('field w-[5.5rem] px-2 py-2.5 text-lg', mono)}
          value={parts.year}
          disabled={disabled}
          aria-label={t('date.year')}
          min={yearFloor}
          max={yearCeiling}
          onChange={(event) => {
            const year = Number(event.target.value);
            // Ignore half-typed years rather than emitting a date in year 14.
            if (year >= yearFloor && year <= yearCeiling) emit({ ...parts, year });
          }}
        />
      </div>

      <p className={cn('mt-1 text-sm text-muted', mono)} aria-live="polite">
        {valid ? formatDate(parsed.toISOString(), locale) : t('date.none')}
      </p>
    </div>
  );
}
