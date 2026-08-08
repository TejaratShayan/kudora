import { describe, expect, it } from 'vitest';

import { computeLayout, coinsLeft } from './geometry';

/**
 * The arithmetic behind the signature element.
 *
 * These are not incidental unit tests — the discreteness IS the design. If
 * `500 / 25` ever stops producing twenty countable coins, or a part-coin starts
 * rounding up, the element silently becomes the progress bar DESIGN.md §7
 * explicitly rejected.
 */

const base = { scale: 'interactive' as const, denomination: 25, total: 500 };

describe('computeLayout', () => {
  it('renders a 500 allowance as twenty slots of 25', () => {
    const layout = computeLayout({ ...base, remaining: 500, held: 0 });
    expect(layout.slots).toBe(20);
    expect(layout.stackedWhole).toBe(20);
    expect(layout.spentSlots).toBe(0);
  });

  it('keeps all twenty slots after spending, so absence is visible', () => {
    const layout = computeLayout({ ...base, remaining: 100, held: 0 });
    expect(layout.slots).toBe(20);
    expect(layout.stackedWhole).toBe(4);
    expect(layout.spentSlots).toBe(16);
  });

  it('truncates to whole coins and shows the remainder as a part-coin', () => {
    // 340 is 13 whole coins and 60% of a fourteenth. Rounding either way lies.
    const layout = computeLayout({ ...base, remaining: 340, held: 0 });
    expect(layout.stackedWhole).toBe(13);
    expect(layout.stackedFraction).toBeCloseTo(0.6, 5);
  });

  it('moves held coins OUT of the stack rather than duplicating them', () => {
    const layout = computeLayout({ ...base, remaining: 500, held: 50 });
    expect(layout.heldWhole).toBe(2);
    expect(layout.stackedWhole).toBe(18);
  });

  it('never lets held exceed the balance', () => {
    const layout = computeLayout({ ...base, remaining: 50, held: 500 });
    expect(layout.heldWhole).toBe(2);
    expect(layout.stackedWhole).toBe(0);
  });

  it('detaches from the TOP of the stack', () => {
    const full = computeLayout({ ...base, remaining: 500, held: 0 });
    const partly = computeLayout({ ...base, remaining: 200, held: 0 });
    // A lower balance means a shorter stack, so the detach point is further down
    // the column (a larger y in a top-down coordinate system).
    expect(partly.detachY).toBeGreaterThan(full.detachY);
  });

  it('degrades safely on a zero balance', () => {
    const layout = computeLayout({ ...base, remaining: 0, held: 0 });
    expect(layout.stackedWhole).toBe(0);
    expect(layout.stackedFraction).toBe(0);
    expect(layout.spentSlots).toBe(20);
  });
});

describe('coinsLeft', () => {
  it('rounds UP, because a part-coin is still a coin you can count', () => {
    expect(coinsLeft(340, 25)).toBe(14);
    expect(coinsLeft(325, 25)).toBe(13);
    expect(coinsLeft(1, 25)).toBe(1);
    expect(coinsLeft(0, 25)).toBe(0);
  });
});
