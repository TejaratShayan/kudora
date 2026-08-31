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
        ONE CONTROL, and the three typed fields are gone.

        They were a day select, a month select and a year input, defended at
        length above: keyboard-first, no popover to position inside an RTL
        drawer, nothing to trap focus. That defence held while they were the only
        way in. Beside a calendar they were two ways to do one thing, in a row
        that needed 260px and wrapped awkwardly under 300, and the second way was
        the one nobody used.

        What the fields WERE good at has to survive their removal, and it is one
        thing: reaching a year far from today. A birthday in 1370 is thirty-five
        steps from 1405 if the only year control is an arrow. That is what the
        year GRID inside the calendar is for — two clicks, not thirty-five.
      */}
      <Popover
        align="start"
        label={t('date.pick')}
        className="w-[268px] p-2"
        trigger={(props) => (
          <button
            type="button"
            id={id}
            {...props}
            disabled={disabled}
            className={cn(
              'field flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-lg',
              mono,
              !valid && 'text-muted-3',
            )}
          >
            <bdi>{valid ? formatDate(parsed.toISOString(), locale) : t('date.none')}</bdi>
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
  );
}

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
  /**
   * Clicking the year swaps the day grid for a grid of years.
   *
   * This is what replaces the typed year field. An arrow that moves twelve
   * months is thirty-five presses from a birthday; a page of twenty-four years
   * is two. Without it, removing the inputs would have made the commonest date
   * in the product the hardest one to enter.
   */
  const [pickingYear, setPickingYear] = useState(false);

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

  /**
   * Twenty-four years at a time, aligned so the shown year is always on the page
   * rather than at an arbitrary offset from it.
   */
  const PAGE = 24;
  const pageStart = Math.max(yearFloor, shown.year - (shown.year % PAGE));
  const yearPage = Array.from({ length: PAGE }, (_, i) => pageStart + i).filter(
    (year) => year >= yearFloor && year <= yearCeiling,
  );
  const shiftYearPage = (direction: number): void => {
    const next = shown.year + direction * PAGE;
    if (next < yearFloor || next > yearCeiling) return;
    setShown((current) => ({ ...current, year: next }));
  };

  const weekdays = jalali ? WEEKDAYS_FA : WEEKDAYS_EN;

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-1">
        <Stepper
          label={t('date.month')}
          onBack={() => (pickingYear ? shiftYearPage(-1) : step(-1))}
          onNext={() => (pickingYear ? shiftYearPage(1) : step(1))}
        >
          {pickingYear ? (
            <span className={mono}>
              {formatYear(yearPage[0] ?? shown.year, locale)}–
              {formatYear(yearPage.at(-1) ?? shown.year, locale)}
            </span>
          ) : (
            months[shown.month - 1]
          )}
        </Stepper>

        {/* The year is a BUTTON, which is the whole affordance. */}
        <button
          type="button"
          aria-expanded={pickingYear}
          onClick={() => setPickingYear((open) => !open)}
          className={cn(
            'pressable shrink-0 rounded-control px-2 py-1 text-sm font-medium',
            pickingYear ? 'bg-accent-soft text-accent-strong' : 'text-ink hover:bg-surface-head',
            mono,
          )}
        >
          {formatYear(shown.year, locale)}
        </button>
      </div>

      {pickingYear && (
        <div className="grid grid-cols-4 gap-0.5">
          {yearPage.map((year) => (
            <button
              key={year}
              type="button"
              aria-pressed={year === shown.year}
              onClick={() => {
                setShown((current) => ({ ...current, year }));
                setPickingYear(false);
              }}
              className={cn(
                'pressable grid h-9 place-items-center rounded-control text-base',
                mono,
                year === shown.year
                  ? 'bg-accent font-semibold text-on-accent'
                  : 'text-ink hover:bg-surface-head',
              )}
            >
              {formatYear(year, locale)}
            </button>
          ))}
        </div>
      )}

      {!pickingYear && (
        <>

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
        </>
      )}
    </div>
  );
}

/** Back / label / forward, used for the month and for a page of years. */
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
