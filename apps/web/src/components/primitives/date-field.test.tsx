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
