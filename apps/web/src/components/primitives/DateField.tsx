import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { NavIcon } from '@/components/shell/NavIcon';
import { Popover } from './Popover';
import { formatDate, formatYear, numericFontClass } from '@/lib/format';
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

  /*
   * The DAY, whatever shape the caller had.
   *
   * The prop is documented as `YYYY-MM-DD`, and every API that feeds it stores a
   * Prisma `@db.Date` — which serialises to a full instant,
   * `1994-06-02T00:00:00.000Z`. Handed that, the old line built
   * `1994-06-02T00:00:00.000ZT12:00:00Z`, got Invalid Date, decided the value
   * was absent and displayed TODAY. On the personnel screen that made a saved
   * birthday look like it had never been written: correct in the database, and
   * the field reopened on today's date every time.
   *
   * Slicing here rather than at each call site because there is one of these and
   * there will be many of those, and the next one to forget is the next bug.
   */
  const day = value.slice(0, 10);
  const parsed = day === '' ? null : new Date(`${day}T12:00:00Z`);
  const valid = parsed !== null && !Number.isNaN(parsed.getTime());
  const today = new Date();
  const parts: JalaliParts = jalali
    ? toJalali(valid ? parsed : today)
    : toGregorian(valid ? parsed : today);

  const months = jalali ? JALALI_MONTHS : GREGORIAN_MONTHS;
  const daysInMonth = jalali
    ? jalaliMonthLength(parts.year, parts.month)
    : gregorianMonthLength(parts.year, parts.month);

  /**
   * What is in the year box WHILE it is being typed, or null when it is showing
   * the committed value. See the comment on the input itself.
   */
  const [draft, setDraft] = useState<string | null>(null);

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
      {/*
        WRAPS rather than overflows. Three controls with fixed-width day and year
        need ~260px; dropped into a narrower column they used to spill sideways,
        overlap each other and give the whole sheet a horizontal scrollbar. The
        month select also gets `min-w-0`, without which a flex child refuses to
        shrink below its content and pushes the row wide on its own.
      */}
      <div className="flex flex-wrap items-stretch gap-1.5">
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
          className="field min-w-0 flex-1 basis-24 px-2 py-2.5 text-lg"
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

        {/*
          THE YEAR IS DRAFTED LOCALLY, and that is the whole fix.

          This was a fully controlled input whose onChange dropped any value
          outside [yearFloor, yearCeiling]. Every intermediate state of typing a
          year is outside it: from 1405, backspacing gives 140, which is below
          the floor, so nothing was emitted, so the prop never moved, so React
          re-rendered 1405 and the keystroke was undone. The field could not be
          typed into at all — only nudged with the spinner arrows, one year per
          click, which for a birthday is about thirty clicks from the default.

          The guard was right that a date in year 14 must never be emitted. It
          was wrong to reject the keystroke instead of holding it. So `draft`
          holds whatever is being typed, `emit` fires only when it parses in
          range, and blur snaps back to the last good value.
        */}
        <input
          type="number"
          className={cn('field w-[5.5rem] px-2 py-2.5 text-lg', mono)}
          value={draft ?? parts.year}
          disabled={disabled}
          aria-label={t('date.year')}
          min={yearFloor}
          max={yearCeiling}
          onChange={(event) => {
            const text = event.target.value;
            setDraft(text);
            const year = Number(text);
            if (text !== '' && year >= yearFloor && year <= yearCeiling) {
              emit({ ...parts, year });
            }
          }}
          onBlur={() => setDraft(null)}
        />

        {/*
          THE PICKER SITS BESIDE THE FIELDS RATHER THAN REPLACING THEM.

          The note at the top of this file argues against a calendar grid, and
          it is still right about the case it describes: a birthday in 1370 is
          thirty-five month-clicks away, and somebody who knows the number should
          be able to type it. It was wrong only in assuming that is the ONLY
          case. "Some Thursday next month" is a real question this product asks —
          a survey window, a period close — and browsing is the honest answer to
          it.

          So both. The fields stay keyboard-first and remain the default path;
          the calendar is one button away for the dates people look for rather
          than know.
        */}
        <Popover
          align="start"
          label={t('date.pick')}
          className="w-[268px] p-2"
          trigger={(props) => (
            <button
              type="button"
              {...props}
              disabled={disabled}
              aria-label={t('date.pick')}
              className="field pressable grid w-11 shrink-0 place-items-center"
            >
              <NavIcon name="celebrations" size={16} />
            </button>
          )}
        >
          <CalendarGrid
            parts={parts}
            jalali={jalali}
            months={months}
            yearFloor={yearFloor}
            yearCeiling={yearCeiling}
            valid={valid}
            onPick={(next) => emit(next)}
          />
        </Popover>
      </div>

      <p className={cn('mt-1 text-sm text-muted', mono)} aria-live="polite">
        {valid ? formatDate(parsed.toISOString(), locale) : t('date.none')}
      </p>
    </div>
  );
}

/**
 * A month at a time.
 *
 * ── The week does not start on the same day in both calendars ────────────────
 *
 * The Persian week begins on Saturday and the Gregorian one, here, on Sunday.
 * `Date#getUTCDay` counts from Sunday, so the Jalali column index is shifted by
 * one — get that wrong and every date lands one column off, which looks like a
 * styling problem and is an off-by-one.
 *
 * ── Year navigation is a first-class control, not a consequence ──────────────
 *
 * Its own pair of arrows beside the month's. A calendar reached only by month
 * steps is thirty-five clicks from a birthday, which is the exact complaint the
 * typed fields exist to answer; a picker that cannot cross years quickly would
 * be decoration beside them.
 */
function CalendarGrid({
  parts,
  jalali,
  months,
  yearFloor,
  yearCeiling,
  valid,
  onPick,
}: {
  parts: JalaliParts;
  jalali: boolean;
  months: readonly string[];
  yearFloor: number;
  yearCeiling: number;
  /** False when the field is empty: nothing is "today's selection" to mark. */
  valid: boolean;
  onPick: (next: JalaliParts) => void;
}) {
  const { t } = useTranslation();
  const locale = useLocale();
  const mono = numericFontClass(locale);
  const [shown, setShown] = useState({ year: parts.year, month: parts.month });

  const length = jalali
    ? jalaliMonthLength(shown.year, shown.month)
    : gregorianMonthLength(shown.year, shown.month);

  const first = jalali
    ? fromJalali({ ...shown, day: 1 })
    : fromGregorian({ ...shown, day: 1 });
  // getUTCDay is Sunday-based; the Persian week starts on Saturday.
  const offset = jalali ? (first.getUTCDay() + 1) % 7 : first.getUTCDay();

  const step = (months: number): void => {
    const total = shown.year * 12 + (shown.month - 1) + months;
    const year = Math.floor(total / 12);
    if (year < yearFloor || year > yearCeiling) return;
    setShown({ year, month: (total % 12) + 1 });
  };

  const weekdays = jalali ? WEEKDAYS_FA : WEEKDAYS_EN;

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-1">
        <Stepper label={t('date.month')} onBack={() => step(-1)} onNext={() => step(1)}>
          {months[shown.month - 1]}
        </Stepper>
        <Stepper label={t('date.year')} onBack={() => step(-12)} onNext={() => step(12)}>
          <span className={mono}>{formatYear(shown.year, locale)}</span>
        </Stepper>
      </div>

      <div className="mb-1 grid grid-cols-7 gap-0.5">
        {weekdays.map((day, index) => (
          <span key={index} className="grid h-6 place-items-center text-2xs text-muted-3">
            {day}
          </span>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-0.5">
        {Array.from({ length: offset }, (_, i) => <span key={`pad-${i}`} />)}
        {Array.from({ length }, (_, i) => i + 1).map((day) => {
          const selected =
            valid && day === parts.day && shown.month === parts.month && shown.year === parts.year;
          return (
            <button
              key={day}
              type="button"
              aria-pressed={selected}
              onClick={() => onPick({ ...shown, day })}
              className={cn(
                'pressable grid h-8 place-items-center rounded-control text-base',
                mono,
                selected
                  ? 'bg-accent text-on-accent font-semibold'
                  : 'text-ink hover:bg-surface-head',
              )}
            >
              {formatYear(day, locale)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Back / label / forward, used for both the month and the year. */
function Stepper({
  children,
  label,
  onBack,
  onNext,
}: {
  children: React.ReactNode;
  label: string;
  onBack: () => void;
  onNext: () => void;
}) {
  const arrow = 'pressable grid size-6 shrink-0 place-items-center rounded-control text-muted hover:text-ink';
  return (
    <div className="flex min-w-0 flex-1 items-center justify-between gap-0.5">
      {/*
        One chevron, drawn toward the end of the line, mirrored per button and
        again by direction. `rtl:-scale-x-100` is what keeps "previous" pointing
        the way a Persian reader expects without a second glyph to keep in step.
      */}
      <button type="button" aria-label={`${label} −`} onClick={onBack} className={arrow}>
        <span className="-scale-x-100 rtl:scale-x-100">
          <NavIcon name="chevron" size={14} />
        </span>
      </button>
      <span className="truncate text-sm font-medium text-ink">{children}</span>
      <button type="button" aria-label={`${label} +`} onClick={onNext} className={arrow}>
        <span className="rtl:-scale-x-100">
          <NavIcon name="chevron" size={14} />
        </span>
      </button>
    </div>
  );
}

/** Saturday-first, matching the Persian week. */
const WEEKDAYS_FA = ['ش', 'ی', 'د', 'س', 'چ', 'پ', 'ج'] as const;
const WEEKDAYS_EN = ['S', 'M', 'T', 'W', 'T', 'F', 'S'] as const;
