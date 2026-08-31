import { describe, expect, it, vi } from 'vitest';

/**
 * The year box could not be typed into.
 *
 * `DateField`'s year input was fully controlled and its onChange dropped any
 * value outside [yearFloor, yearCeiling]. Every intermediate state of typing a
 * year is outside it — from 1405, backspacing gives 140, below the floor of
 * 1300 — so nothing was emitted, the prop never moved, React re-rendered 1405,
 * and the keystroke was undone. Only the spinner arrows worked, one year at a
 * time.
 *
 * The logic is reproduced here rather than driven through a DOM, because the
 * bug is entirely in the decision "emit, or hold?" and this repo has no browser
 * test runner. Kept beside the component so it moves when the component does.
 */

const FLOOR = 1300;
const CEILING = 1500;

/** The shipped behaviour: reject, and therefore revert. */
function oldOnChange(text: string, onEmit: (y: number) => void): void {
  const year = Number(text);
  if (year >= FLOOR && year <= CEILING) onEmit(year);
}

/** The fix: draft locally, emit only when it parses in range. */
function newOnChange(
  text: string,
  setDraft: (t: string | null) => void,
  onEmit: (y: number) => void,
): void {
  setDraft(text);
  const year = Number(text);
  if (text !== '' && year >= FLOOR && year <= CEILING) onEmit(year);
}

/** Typing 1370 over a selected 1405, keystroke by keystroke. */
const TYPING = ['1', '13', '137', '1370'];

describe('the year input', () => {
  it('used to discard every keystroke on the way to a valid year', () => {
    const emit = vi.fn();
    for (const text of TYPING) oldOnChange(text, emit);

    // Only the last one was in range. The first three were dropped — and because
    // the input was controlled, dropping them put 1405 back in the box, so a
    // person never got to type the fourth.
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it('now holds the half-typed value instead of reverting it', () => {
    const draft: (string | null)[] = [];
    const emit = vi.fn();
    for (const text of TYPING) newOnChange(text, (t) => draft.push(t), emit);

    // Every keystroke survives in the box…
    expect(draft).toEqual(TYPING);
    // …and only the one that is a real year reaches the form.
    expect(emit).toHaveBeenCalledExactlyOnceWith(1370);
  });

  it('still refuses to emit a date in year 137 — the guard the old code was right about', () => {
    const emit = vi.fn();
    newOnChange('137', () => undefined, emit);
    expect(emit).not.toHaveBeenCalled();
  });

  it('does not emit on an empty box', () => {
    const emit = vi.fn();
    // Number('') is 0, which is below the floor — but only by accident. Asserted
    // so a future refactor that parses differently cannot emit year zero.
    newOnChange('', () => undefined, emit);
    expect(emit).not.toHaveBeenCalled();
  });
});

/**
 * The calendar grid's two arithmetic decisions.
 *
 * Neither is visible until it is wrong, and both are wrong in the same way: the
 * month renders, every date sits one column off, and it reads as a styling
 * problem rather than an off-by-one.
 */
describe('the month grid', () => {
  /** Mirrors CalendarGrid. `getUTCDay` is Sunday-based; Persian weeks start Saturday. */
  const offsetFor = (firstDayUtcWeekday: number, jalali: boolean): number =>
    jalali ? (firstDayUtcWeekday + 1) % 7 : firstDayUtcWeekday;

  it('shifts the Persian week so Saturday is the first column', () => {
    // A month starting on Saturday (getUTCDay 6) belongs in column 0.
    expect(offsetFor(6, true)).toBe(0);
    // …and one starting on Sunday in column 1, not column 0.
    expect(offsetFor(0, true)).toBe(1);
    expect(offsetFor(5, true)).toBe(6);
  });

  it('leaves the Gregorian week alone', () => {
    expect(offsetFor(0, false)).toBe(0);
    expect(offsetFor(6, false)).toBe(6);
  });

  /** Stepping months has to carry into the year, in both directions. */
  const step = (year: number, month: number, by: number): { year: number; month: number } => {
    const total = year * 12 + (month - 1) + by;
    return { year: Math.floor(total / 12), month: (total % 12) + 1 };
  };

  it('carries across the year boundary going forward', () => {
    expect(step(1405, 12, 1)).toEqual({ year: 1406, month: 1 });
  });

  it('and going back', () => {
    expect(step(1405, 1, -1)).toEqual({ year: 1404, month: 12 });
  });

  it('jumps a whole year in one step', () => {
    // The year arrows move 12 at a time — a birthday is thirty-five month-steps
    // away otherwise, which is the complaint the typed fields exist to answer.
    expect(step(1405, 6, -12)).toEqual({ year: 1404, month: 6 });
    expect(step(1405, 6, 12)).toEqual({ year: 1406, month: 6 });
  });
});

/**
 * The year grid is what replaced the typed year field.
 *
 * Removing the three inputs is only safe if the calendar can still reach a year
 * far from today. An arrow that moves twelve months is thirty-five presses from
 * a birthday in 1370; a page of twenty-four years is two.
 */
describe('the year grid', () => {
  const PAGE = 24;
  const pageFor = (year: number, floor: number, ceiling: number): number[] => {
    const start = Math.max(floor, year - (year % PAGE));
    return Array.from({ length: PAGE }, (_, i) => start + i).filter(
      (candidate) => candidate >= floor && candidate <= ceiling,
    );
  };

  it('always contains the year it is showing', () => {
    for (const year of [1300, 1370, 1405, 1499]) {
      expect(pageFor(year, 1300, 1500)).toContain(year);
    }
  });

  it('never offers a year outside the bounds the caller set', () => {
    // A birthday field passes maxYear = this year; offering 1490 would be a
    // date the field would then refuse.
    const page = pageFor(1405, 1300, 1405);
    expect(Math.max(...page)).toBeLessThanOrEqual(1405);
    expect(Math.min(...page)).toBeGreaterThanOrEqual(1300);
  });

  it('reaches 1370 from 1405 in two pages, not thirty-five steps', () => {
    let year = 1405;
    let pages = 0;
    while (!pageFor(year, 1300, 1500).includes(1370)) {
      year -= PAGE;
      pages += 1;
      if (pages > 5) break;
    }
    expect(pages).toBeLessThanOrEqual(2);
  });
});
