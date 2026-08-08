import { describe, expect, it } from 'vitest';

import {
  ANTI_TRADING_DEFAULTS,
  applyPairCap,
  isEndOfPeriodDumping,
  reciprocityScore,
  suspicionLevel,
  type AntiTradingThresholds,
} from './anti-trading.js';
import {
  CAFE_DEFAULTS,
  VOUCHER_ALPHABET,
  checkCafePurchase,
  formatVoucherCode,
  generateVoucherCode,
  isVoucherBurnable,
  voucherExpiresAt,
} from './cafe.js';

/**
 * Boundary and property coverage for the rules, complementing the existing
 * behavioural tests rather than repeating them.
 *
 * Everything here is about the edges: the exact instant a voucher dies, the exact
 * threshold at which a pair is flagged, a limit of zero, a cap lowered beneath
 * history. Those are where the real defects live, and where an admin changing a
 * Setting at runtime takes the code somewhere it was never exercised.
 */
describe('the pair cap under adversarial and administrative edges', () => {
  const cap = ANTI_TRADING_DEFAULTS.pairSpendableCapPerSeason;

  it('credits nothing and forfeits nothing for a zero-value recognition', () => {
    expect(applyPairCap({ faceValue: 0, alreadySpendable: 0, cap })).toEqual({
      spendable: 0,
      forfeited: 0,
    });
  });

  it('treats a negative cap as disabled, exactly like zero', () => {
    expect(applyPairCap({ faceValue: 500, alreadySpendable: 9999, cap: -1 })).toEqual({
      spendable: 500,
      forfeited: 0,
    });
  });

  it('gives the last Kudo of headroom rather than rounding it away', () => {
    expect(applyPairCap({ faceValue: 1, alreadySpendable: cap - 1, cap })).toEqual({
      spendable: 1,
      forfeited: 0,
    });
  });

  it('forfeits the very next Kudo after the cap', () => {
    expect(applyPairCap({ faceValue: 1, alreadySpendable: cap, cap })).toEqual({
      spendable: 0,
      forfeited: 1,
    });
  });

  it('never lets a running total exceed the cap, for any sequence of sends', () => {
    // Property test over pseudo-random sequences: whatever order and sizes a
    // colluding pair choose, the season total lands on the cap and stops.
    let seed = 0x4b55_444f;
    const rand = (): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };

    for (let trial = 0; trial < 200; trial++) {
      let running = 0;
      let forfeitedTotal = 0;
      let receivedTotal = 0;

      for (let i = 0; i < 20; i++) {
        const faceValue = 1 + Math.floor(rand() * 125);
        const r = applyPairCap({ faceValue, alreadySpendable: running, cap });
        running += r.spendable;
        forfeitedTotal += r.forfeited;
        receivedTotal += faceValue;

        expect(running).toBeLessThanOrEqual(cap);
        expect(r.spendable).toBeGreaterThanOrEqual(0);
        expect(r.forfeited).toBeGreaterThanOrEqual(0);
      }

      // Nothing vanishes unaccounted for across the whole season either.
      expect(running + forfeitedTotal).toBe(receivedTotal);
    }
  });

  it('stops crediting immediately when an admin lowers the cap below existing history', () => {
    // Admin drops the cap from 150 to 50 mid-season; a receiver already on 150 must
    // forfeit everything from then on, and must never be asked to give anything back.
    const r = applyPairCap({ faceValue: 40, alreadySpendable: 150, cap: 50 });
    expect(r).toEqual({ spendable: 0, forfeited: 40 });
  });

  it('reopens headroom when an admin raises the cap', () => {
    expect(applyPairCap({ faceValue: 100, alreadySpendable: 150, cap: 300 })).toEqual({
      spendable: 100,
      forfeited: 0,
    });
  });
});

describe('reciprocity scoring is symmetric and bounded', () => {
  it('gives the same score whichever way round the pair is read', () => {
    for (const [a, b] of [
      [100, 25],
      [0, 300],
      [50, 50],
      [7, 13],
    ] as const) {
      expect(reciprocityScore({ aToB: a, bToA: b })).toBeCloseTo(
        reciprocityScore({ aToB: b, bToA: a }),
        10,
      );
    }
  });

  it('stays within 0 and 1 for every input it can be handed', () => {
    for (const a of [0, 1, 25, 500, 10_000]) {
      for (const b of [0, 1, 25, 500, 10_000]) {
        const score = reciprocityScore({ aToB: a, bToA: b });
        expect(score).toBeGreaterThanOrEqual(0);
        expect(score).toBeLessThanOrEqual(1);
      }
    }
  });

  it('accepts a whole PairFlow without complaining about the extra fields', () => {
    // The signature takes exchangeCount and fastestReplyMinutes it does not use, so
    // callers can pass a PairFlow straight through. Worth pinning: removing them
    // would break every call site at compile time only.
    expect(
      reciprocityScore({ aToB: 100, bToA: 100, exchangeCount: 12, fastestReplyMinutes: 3 }),
    ).toBe(1);
  });
});

describe('the suspicion signal fires exactly at its thresholds and no earlier', () => {
  const t = ANTI_TRADING_DEFAULTS;

  it('says nothing one exchange below the volume threshold', () => {
    expect(
      suspicionLevel(
        { aToB: 400, bToA: 400, exchangeCount: t.reciprocityMinExchanges - 1, fastestReplyMinutes: 1 },
        t,
      ),
    ).toBe('none');
  });

  it('starts looking at exactly the volume threshold', () => {
    expect(
      suspicionLevel(
        { aToB: 400, bToA: 400, exchangeCount: t.reciprocityMinExchanges, fastestReplyMinutes: 9999 },
        t,
      ),
    ).toBe('review');
  });

  it('flags at exactly the reciprocity threshold, not only above it', () => {
    // score = 400/500 = 0.8, which is exactly reciprocityReviewScore.
    expect(
      suspicionLevel({ aToB: 500, bToA: 400, exchangeCount: 12, fastestReplyMinutes: 9999 }, t),
    ).toBe('review');
  });

  it('stays quiet just below the reciprocity threshold', () => {
    // 390/500 = 0.78
    expect(
      suspicionLevel({ aToB: 500, bToA: 390, exchangeCount: 12, fastestReplyMinutes: 9999 }, t),
    ).toBe('none');
  });

  it('escalates at exactly the fast-reply threshold', () => {
    expect(
      suspicionLevel(
        { aToB: 400, bToA: 400, exchangeCount: 12, fastestReplyMinutes: t.fastReciprocationMinutes },
        t,
      ),
    ).toBe('high');
  });

  it('does not escalate one minute past the fast-reply threshold', () => {
    expect(
      suspicionLevel(
        {
          aToB: 400,
          bToA: 400,
          exchangeCount: 12,
          fastestReplyMinutes: t.fastReciprocationMinutes + 1,
        },
        t,
      ),
    ).toBe('review');
  });

  it('treats a missing reply time as not-fast rather than as suspicious', () => {
    expect(
      suspicionLevel({ aToB: 400, bToA: 400, exchangeCount: 12, fastestReplyMinutes: null }, t),
    ).toBe('review');
    expect(suspicionLevel({ aToB: 400, bToA: 400, exchangeCount: 12 }, t)).toBe('review');
  });

  it('honours admin-tuned thresholds instead of the compiled-in defaults', () => {
    // These live in Setting and are editable at runtime; a function that ignored
    // the argument would make the admin panel silently ineffective.
    //
    // NOTE the cast. `AntiTradingThresholds` is `typeof ANTI_TRADING_DEFAULTS` on an
    // `as const` object, so every field is a LITERAL type (`10`, `0.8`, …) and the
    // only value that satisfies it is the defaults object itself. Admin-tuned
    // thresholds — the entire point of the parameter — do not typecheck without
    // this cast. The type wants widening to `number` before the admin panel is
    // wired up; see the report.
    const strict = {
      ...ANTI_TRADING_DEFAULTS,
      reciprocityMinExchanges: 2,
      reciprocityReviewScore: 0.5,
    } as unknown as AntiTradingThresholds;
    expect(
      suspicionLevel({ aToB: 100, bToA: 60, exchangeCount: 3, fastestReplyMinutes: 9999 }, strict),
    ).toBe('review');
    expect(
      suspicionLevel(
        { aToB: 100, bToA: 60, exchangeCount: 3, fastestReplyMinutes: 9999 },
        ANTI_TRADING_DEFAULTS,
      ),
    ).toBe('none');
  });
});

describe('end-of-period dumping is a nudge signal, at its exact edges', () => {
  it('fires at exactly the share threshold', () => {
    const t = ANTI_TRADING_DEFAULTS;
    expect(
      isEndOfPeriodDumping({
        givenInWindow: 500 * t.dumpingShareOfAllowance,
        allowance: 500,
        daysRemaining: 1,
      }),
    ).toBe(true);
  });

  it('fires on the last day of the window but not the day before it opens', () => {
    const t = ANTI_TRADING_DEFAULTS;
    expect(
      isEndOfPeriodDumping({ givenInWindow: 400, allowance: 500, daysRemaining: t.dumpingWindowDays }),
    ).toBe(true);
    expect(
      isEndOfPeriodDumping({
        givenInWindow: 400,
        allowance: 500,
        daysRemaining: t.dumpingWindowDays + 1,
      }),
    ).toBe(false);
  });

  it('handles a closed period (zero or negative days remaining) without misfiring', () => {
    expect(isEndOfPeriodDumping({ givenInWindow: 400, allowance: 500, daysRemaining: 0 })).toBe(true);
    expect(isEndOfPeriodDumping({ givenInWindow: 10, allowance: 500, daysRemaining: 0 })).toBe(false);
  });

  it('says no rather than dividing by zero when the user has no allowance', () => {
    expect(isEndOfPeriodDumping({ givenInWindow: 100, allowance: 0, daysRemaining: 1 })).toBe(false);
  });

  it('honours admin-tuned thresholds', () => {
    // Same literal-type problem as above — see the note in `suspicionLevel`.
    const relaxed = {
      ...ANTI_TRADING_DEFAULTS,
      dumpingShareOfAllowance: 0.95,
    } as unknown as AntiTradingThresholds;
    expect(
      isEndOfPeriodDumping({
        givenInWindow: 400,
        allowance: 500,
        daysRemaining: 1,
        thresholds: relaxed,
      }),
    ).toBe(false);
  });
});

describe('café purchase checks at their limits', () => {
  const base = { isActive: true, cost: 60, stock: null as number | null, dailyLimitPerUser: 2 };

  it('blocks immediately when an admin sets the daily limit to zero', () => {
    expect(checkCafePurchase({ item: { ...base, dailyLimitPerUser: 0 }, spendableBalance: 500, redeemedToday: 0 })).toEqual(
      { ok: false, reason: 'DAILY_LIMIT_REACHED', limit: 0 },
    );
  });

  it('keeps blocking if the count somehow overshoots the limit', () => {
    expect(
      checkCafePurchase({ item: base, spendableBalance: 500, redeemedToday: 99 }).reason,
    ).toBe('DAILY_LIMIT_REACHED');
  });

  it('treats negative stock as out of stock rather than as a strange kind of available', () => {
    expect(
      checkCafePurchase({ item: { ...base, stock: -1 }, spendableBalance: 500, redeemedToday: 0 }),
    ).toEqual({ ok: false, reason: 'OUT_OF_STOCK' });
  });

  it('allows a free item to anyone, including someone with nothing', () => {
    expect(
      checkCafePurchase({ item: { ...base, cost: 0 }, spendableBalance: 0, redeemedToday: 0 }),
    ).toEqual({ ok: true });
  });

  it('reports the full shortfall when the balance is somehow negative', () => {
    expect(
      checkCafePurchase({ item: base, spendableBalance: -10, redeemedToday: 0 }),
    ).toEqual({ ok: false, reason: 'INSUFFICIENT_BALANCE', shortfall: 70 });
  });

  it('checks the daily limit before the balance, so a blocked user is not told to save up', () => {
    expect(
      checkCafePurchase({ item: base, spendableBalance: 0, redeemedToday: 5 }).reason,
    ).toBe('DAILY_LIMIT_REACHED');
  });
});

describe('voucher lifetime and codes at their limits', () => {
  const now = new Date('2026-08-08T10:00:00Z');

  it('falls back to the default TTL when an admin sets it to zero', () => {
    // 0 must not mean "expires instantly" — that would make the item unbuyable and
    // silently strand held coins until the sweep ran.
    expect(voucherExpiresAt(now, 0).getTime()).toBe(
      now.getTime() + CAFE_DEFAULTS.voucherTtlMinutes * 60_000,
    );
  });

  it('falls back to the default TTL for a negative or undefined value', () => {
    const expected = now.getTime() + CAFE_DEFAULTS.voucherTtlMinutes * 60_000;
    expect(voucherExpiresAt(now, -30).getTime()).toBe(expected);
    expect(voucherExpiresAt(now, undefined).getTime()).toBe(expected);
  });

  it('does not mutate the date it was handed', () => {
    const issued = new Date(now);
    voucherExpiresAt(issued, 15);
    expect(issued.getTime()).toBe(now.getTime());
  });

  it('is already dead at the exact instant of expiry, not one millisecond later', () => {
    // `<=`. A voucher whose expiry is exactly now must not be burnable, or two
    // clocks a millisecond apart disagree about whether the coffee was paid for.
    expect(isVoucherBurnable({ expiresAt: now, redeemedAt: null }, now)).toEqual({
      ok: false,
      reason: 'EXPIRED',
    });
  });

  it('is still burnable one millisecond before expiry', () => {
    expect(
      isVoucherBurnable({ expiresAt: new Date(now.getTime() + 1), redeemedAt: null }, now),
    ).toEqual({ ok: true });
  });

  it('uses an alphabet of exactly 32 distinct symbols, so 8 characters carry 40 bits', () => {
    expect(VOUCHER_ALPHABET).toHaveLength(32);
    expect(new Set(VOUCHER_ALPHABET).size).toBe(32);
  });

  it('produces an empty code for a zero length rather than throwing', () => {
    expect(generateVoucherCode(0, () => 0.5)).toBe('');
  });

  it('stays inside the alphabet even when the rng returns its extremes', () => {
    // rng() === 1 would index past the end; the implementation falls back to the
    // first symbol rather than emitting "undefined".
    expect(generateVoucherCode(4, () => 1)).toBe(VOUCHER_ALPHABET[0]!.repeat(4));
    expect(generateVoucherCode(4, () => 0)).toBe(VOUCHER_ALPHABET[0]!.repeat(4));
    expect(generateVoucherCode(4, () => 0.999999)).toBe(VOUCHER_ALPHABET.at(-1)!.repeat(4));
  });

  it('leaves short codes ungrouped instead of adding a trailing hyphen', () => {
    expect(formatVoucherCode('ABCD')).toBe('ABCD');
    expect(formatVoucherCode('')).toBe('');
    expect(formatVoucherCode('ABCDE')).toBe('ABCD-E');
  });

  it('keeps the default code length at 8, which the counter UI and the QR assume', () => {
    expect(CAFE_DEFAULTS.voucherCodeLength).toBe(8);
    expect(generateVoucherCode(undefined, () => 0.5)).toHaveLength(8);
  });
});
