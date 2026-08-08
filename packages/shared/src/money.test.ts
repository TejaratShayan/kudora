import { describe, expect, it } from 'vitest';

import { BPS_SCALE, applyMultiplier } from './constants.js';

/**
 * `applyMultiplier` is the only place in the codebase where a Kudo amount is
 * multiplied, and it had no tests.
 *
 * It matters more than its three lines suggest. Its output becomes
 * `Recognition.bonusAmount`, which is charged to the company pool, posted as a
 * separate BONUS ledger entry, counted towards the anti-trading pair cap, and
 * constrained in the database by `Recognition_bonus_non_negative`. A rounding
 * change here shows up as a coin-conservation failure at the far end of the system,
 * where it is very hard to trace back.
 *
 * The rule: integer basis points in, whole Kudos out, rounded half-up,
 * deterministically. No floats survive the call.
 */
describe('applyMultiplier', () => {
  it('leaves the amount untouched at ×1.00', () => {
    for (const amount of [5, 10, 25, 50, 100]) {
      expect(applyMultiplier(amount, BPS_SCALE)).toBe(amount);
    }
  });

  it('applies a whole-number multiplier exactly', () => {
    expect(applyMultiplier(100, 12500)).toBe(125);
    expect(applyMultiplier(50, 11000)).toBe(55);
    expect(applyMultiplier(20, 11500)).toBe(23);
  });

  it('rounds half-up rather than to even, so the company pool never rounds against the receiver', () => {
    // 25 × 1.10 = 27.5 → 28, not 27. Banker's rounding would give 28 here and 26
    // for 25 × 1.06 = 26.5, which is the inconsistency being avoided.
    expect(applyMultiplier(25, 11000)).toBe(28);
    expect(applyMultiplier(5, 11000)).toBe(6);
    expect(applyMultiplier(25, 10600)).toBe(27);
  });

  it('rounds down below the half', () => {
    expect(applyMultiplier(5, 12500)).toBe(6); // 6.25
    expect(applyMultiplier(5, 11500)).toBe(6); // 5.75 → 6
    expect(applyMultiplier(9, 10400)).toBe(9); // 9.36
  });

  it('always returns a whole number, never a fraction', () => {
    for (let amount = 1; amount <= 100; amount++) {
      for (const bps of [10000, 10500, 11000, 11500, 12500, 13333, 9999]) {
        const result = applyMultiplier(amount, bps);
        expect(Number.isInteger(result), `${amount} × ${bps} produced ${result}`).toBe(true);
      }
    }
  });

  it('never produces a negative bonus for any multiplier at or above ×1.00', () => {
    // The database rejects a negative bonusAmount, so this failing here would turn
    // into a constraint violation at send time.
    for (let amount = 1; amount <= 100; amount++) {
      for (const bps of [10000, 10001, 11000, 12500, 20000]) {
        expect(applyMultiplier(amount, bps) - amount).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('is monotonic in the amount, so a bigger send is never worth less', () => {
    for (const bps of [10000, 11000, 12500]) {
      let previous = -1;
      for (let amount = 1; amount <= 100; amount++) {
        const credited = applyMultiplier(amount, bps);
        expect(credited).toBeGreaterThanOrEqual(previous);
        previous = credited;
      }
    }
  });

  it('is monotonic in the multiplier, so a hotter tag is never worth less', () => {
    let previous = -1;
    for (const bps of [10000, 10500, 11000, 11500, 12000, 12500]) {
      const credited = applyMultiplier(50, bps);
      expect(credited).toBeGreaterThanOrEqual(previous);
      previous = credited;
    }
  });

  it('credits nothing at a zero multiplier rather than throwing', () => {
    expect(applyMultiplier(100, 0)).toBe(0);
  });

  it('is deterministic — the same inputs always give the same answer', () => {
    // Recognition.multiplierBps is snapshotted at send time precisely so history
    // can be recomputed. That only works if this function is pure.
    const runs = Array.from({ length: 50 }, () => applyMultiplier(37, 11333));
    expect(new Set(runs).size).toBe(1);
  });

  it('does not drift on float arithmetic across the whole legal input range', () => {
    // Amounts are capped at 100 (RECOGNITION_RULES.maxAmount) and multipliers are
    // small integers, so exact integer arithmetic is available as a cross-check.
    for (let amount = 1; amount <= 100; amount++) {
      for (let bps = 10000; bps <= 20000; bps += 137) {
        const product = amount * bps; // exact: well under 2^53
        const expected = Math.floor(product / BPS_SCALE + 0.5);
        expect(applyMultiplier(amount, bps)).toBe(expected);
      }
    }
  });

  it('keeps 10000 as the meaning of ×1.00, which every stored multiplier assumes', () => {
    expect(BPS_SCALE).toBe(10_000);
  });
});
