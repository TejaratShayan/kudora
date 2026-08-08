import { describe, expect, it } from 'vitest';

import {
  ANTI_TRADING_DEFAULTS,
  applyPairCap,
  isEndOfPeriodDumping,
  reciprocityScore,
  suspicionLevel,
} from './anti-trading.js';

/**
 * The rule these tests defend: two colleagues must not be able to manufacture
 * spendable balance for each other. Written before the implementation (§11).
 */
describe('applyPairCap', () => {
  const cap = 150;

  it('credits the full amount when the colleague cap is untouched', () => {
    expect(applyPairCap({ faceValue: 25, alreadySpendable: 0, cap })).toEqual({
      spendable: 25,
      forfeited: 0,
    });
  });

  it('credits the full amount right up to the cap boundary', () => {
    expect(applyPairCap({ faceValue: 50, alreadySpendable: 100, cap })).toEqual({
      spendable: 50,
      forfeited: 0,
    });
  });

  it('splits the credit when a send straddles the cap', () => {
    expect(applyPairCap({ faceValue: 100, alreadySpendable: 100, cap })).toEqual({
      spendable: 50,
      forfeited: 50,
    });
  });

  it('forfeits everything once the cap is reached', () => {
    expect(applyPairCap({ faceValue: 100, alreadySpendable: 150, cap })).toEqual({
      spendable: 0,
      forfeited: 100,
    });
  });

  it('never returns a negative credit even if history already exceeds the cap', () => {
    // Can happen if an admin lowers the cap after credits were granted.
    const r = applyPairCap({ faceValue: 25, alreadySpendable: 500, cap });
    expect(r.spendable).toBe(0);
    expect(r.forfeited).toBe(25);
  });

  it('always conserves the face value across spendable + forfeited', () => {
    for (const faceValue of [5, 10, 25, 50, 100, 125]) {
      for (const alreadySpendable of [0, 40, 100, 149, 150, 300]) {
        const r = applyPairCap({ faceValue, alreadySpendable, cap });
        expect(r.spendable + r.forfeited).toBe(faceValue);
        expect(r.spendable).toBeGreaterThanOrEqual(0);
        expect(r.forfeited).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('makes a reciprocal trade unprofitable once the cap is exhausted', () => {
    // A and B swap 100k four times each across one season.
    let aSpendable = 0;
    for (let i = 0; i < 4; i++) {
      const r = applyPairCap({ faceValue: 100, alreadySpendable: aSpendable, cap });
      aSpendable += r.spendable;
    }
    // 400k exchanged, only the cap is ever spendable.
    expect(aSpendable).toBe(cap);
  });

  it('treats a disabled cap (0 or negative) as unlimited rather than blocking all credit', () => {
    expect(applyPairCap({ faceValue: 100, alreadySpendable: 9999, cap: 0 })).toEqual({
      spendable: 100,
      forfeited: 0,
    });
  });
});

describe('reciprocityScore', () => {
  it('is 0 for a one-directional relationship', () => {
    expect(reciprocityScore({ aToB: 300, bToA: 0, exchangeCount: 6 })).toBe(0);
  });

  it('approaches 1 for a perfectly balanced two-way exchange', () => {
    expect(reciprocityScore({ aToB: 300, bToA: 300, exchangeCount: 12 })).toBeCloseTo(1, 5);
  });

  it('is low when the exchange is lopsided', () => {
    expect(reciprocityScore({ aToB: 300, bToA: 25, exchangeCount: 7 })).toBeLessThan(0.2);
  });

  it('is 0 when nothing has been exchanged', () => {
    expect(reciprocityScore({ aToB: 0, bToA: 0, exchangeCount: 0 })).toBe(0);
  });
});

describe('suspicionLevel', () => {
  const t = ANTI_TRADING_DEFAULTS;

  it('ignores a normal colleague relationship', () => {
    expect(
      suspicionLevel({ aToB: 75, bToA: 25, exchangeCount: 4, fastestReplyMinutes: 2880 }, t),
    ).toBe('none');
  });

  it('flags a balanced high-volume exchange for review', () => {
    expect(
      suspicionLevel({ aToB: 400, bToA: 400, exchangeCount: 16, fastestReplyMinutes: 2880 }, t),
    ).toBe('review');
  });

  it('escalates when reciprocation is also suspiciously fast', () => {
    expect(
      suspicionLevel({ aToB: 400, bToA: 400, exchangeCount: 16, fastestReplyMinutes: 3 }, t),
    ).toBe('high');
  });

  it('does not flag fast reciprocation on its own — thanking back the same day is normal', () => {
    expect(
      suspicionLevel({ aToB: 25, bToA: 25, exchangeCount: 2, fastestReplyMinutes: 4 }, t),
    ).toBe('none');
  });
});

describe('isEndOfPeriodDumping', () => {
  it('flags dumping most of the allowance in the final days', () => {
    expect(
      isEndOfPeriodDumping({ givenInWindow: 400, allowance: 500, daysRemaining: 1 }),
    ).toBe(true);
  });

  it('ignores steady giving mid-period', () => {
    expect(
      isEndOfPeriodDumping({ givenInWindow: 100, allowance: 500, daysRemaining: 15 }),
    ).toBe(false);
  });

  it('ignores a small end-of-period top-up', () => {
    expect(
      isEndOfPeriodDumping({ givenInWindow: 50, allowance: 500, daysRemaining: 2 }),
    ).toBe(false);
  });
});
