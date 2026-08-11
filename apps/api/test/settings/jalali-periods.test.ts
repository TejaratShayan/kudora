import { describe, expect, it } from 'vitest';

import {
  currentPeriodKey,
  daysUntilPeriodClose,
  jalaliMonthBounds,
  proratedAllowance,
} from '../../src/common/time/company-time.js';

/**
 * The allowance month is the JALALI month.
 *
 * It used to be Gregorian, so the giving allowance reset on the 1st of January,
 * February and so on. Nobody at this company works to that calendar: payroll,
 * reporting and every date the product displays are Shamsi, and "this month" to
 * somebody in Tehran means Mordad — not the fortnight of August that overlaps
 * it. The reported "days left" was the visible symptom; the period boundary was
 * the cause.
 */

const TZ = 'Asia/Tehran';

describe('the allowance period is a Jalali month', () => {
  it('PUTS 11 AUGUST 2026 IN MORDAD 1405', () => {
    // 20 Mordad 1405. Under the old Gregorian keying this was period 2026-08,
    // which opened on 23 Tir and closed on 9 Shahrivar — a "month" that begins
    // and ends mid-month for everybody using it.
    expect(currentPeriodKey(new Date('2026-08-11T09:00:00Z'), TZ)).toEqual({
      year: 1405,
      month: 5,
    });
  });

  it('OPENS AND CLOSES AT MIDNIGHT IN TEHRAN, NOT UTC', () => {
    const { opensAt, closesAt } = jalaliMonthBounds(1405, 5, TZ);

    // 1 Mordad 1405 = 23 July 2026. Midnight in Tehran is 20:30 UTC the day
    // before, and getting that wrong shifts every period edge by 3.5 hours —
    // which is a whole evening of sends landing in the wrong month.
    expect(opensAt.toISOString()).toBe('2026-07-22T20:30:00.000Z');
    expect(closesAt.toISOString()).toBe('2026-08-22T20:30:00.000Z');
  });

  it('CLOSES EXACTLY WHERE THE NEXT PERIOD OPENS', () => {
    const mordad = jalaliMonthBounds(1405, 5, TZ);
    const shahrivar = jalaliMonthBounds(1405, 6, TZ);

    // No "23:59:59" fudge: a one-second gap between periods is a hole a send can
    // fall into, and it would belong to no period at all.
    expect(mordad.closesAt.getTime()).toBe(shahrivar.opensAt.getTime());
  });

  it('ROLLS OVER THE YEAR AT NOWRUZ, NOT AT NEW YEAR', () => {
    const esfand = jalaliMonthBounds(1404, 12, TZ);
    const farvardin = jalaliMonthBounds(1405, 1, TZ);

    expect(esfand.closesAt.getTime()).toBe(farvardin.opensAt.getTime());
    // Nowruz 1405 is 21 March 2026.
    expect(farvardin.opensAt.toISOString()).toBe('2026-03-20T20:30:00.000Z');
  });

  it('REPORTS 11 DAYS LEFT ON 20 MORDAD', () => {
    // The number that started this: Mordad has 31 days, so from the 20th there
    // are 11 left. The old code counted to the end of August and said 4 — and 4
    // was not even right for August.
    expect(daysUntilPeriodClose(new Date('2026-08-11T09:00:00Z'), TZ)).toBe(11);
  });

  it('REPORTS 0 ON THE LAST DAY AND 30 ON THE FIRST', () => {
    // Today is excluded, so the last day of the month has nothing left after it.
    // 31 Mordad 1405 = 22 August 2026.
    expect(daysUntilPeriodClose(new Date('2026-08-22T09:00:00Z'), TZ)).toBe(0);
    // 1 Mordad 1405 = 23 July 2026: today plus 30 more.
    expect(daysUntilPeriodClose(new Date('2026-07-23T09:00:00Z'), TZ)).toBe(30);
  });

  it('KNOWS ESFAND IS SHORT', () => {
    // 29 days in a common year, 30 in a leap year. A Gregorian February check
    // would get both wrong.
    const common = jalaliMonthBounds(1404, 12, TZ);
    const leap = jalaliMonthBounds(1403, 12, TZ);
    const days = (b: { opensAt: Date; closesAt: Date }): number =>
      Math.round((b.closesAt.getTime() - b.opensAt.getTime()) / 86_400_000);
    expect(days(common)).toBe(29);
    expect(days(leap)).toBe(30);
  });
});

describe('proration counts Jalali days', () => {
  it('GIVES A JOINER ON THE 1ST OF MORDAD THE FULL AMOUNT', () => {
    expect(
      proratedAllowance({
        fullAmount: 500,
        joinedAt: new Date('2026-07-23T06:00:00Z'), // 1 Mordad 1405
        periodYear: 1405,
        periodMonth: 5,
        timeZone: TZ,
      }),
    ).toBe(500);
  });

  it('COUNTS THE JOINING DAY ITSELF, UNLIKE THE DAYS-LEFT FIGURE', () => {
    // 12/31 of 500 = 193.5 → 194. Twelve, not eleven: somebody who joins on the
    // 20th can give on the 20th. The wallet says "11 days left" on that same
    // date and both are right — see the note on daysUntilPeriodClose.
    expect(
      proratedAllowance({
        fullAmount: 500,
        joinedAt: new Date('2026-08-11T06:00:00Z'),
        periodYear: 1405,
        periodMonth: 5,
        timeZone: TZ,
      }),
    ).toBe(194);
  });

  it('USES 30 DAYS FOR A 30-DAY MONTH', () => {
    // 15 Mehr 1405 = 7 October 2026. Mehr has 30 days, October has 31: a
    // Gregorian denominator would quietly underpay this joiner.
    expect(
      proratedAllowance({
        fullAmount: 600,
        joinedAt: new Date('2026-10-07T06:00:00Z'),
        periodYear: 1405,
        periodMonth: 7,
        timeZone: TZ,
      }),
    ).toBe(320); // 16/30 of 600
  });

  it('NEVER GIVES A JOINER ZERO ON THEIR LAST-DAY ARRIVAL', () => {
    expect(
      proratedAllowance({
        fullAmount: 500,
        joinedAt: new Date('2026-08-22T20:00:00Z'), // 31 Mordad, late evening
        periodYear: 1405,
        periodMonth: 5,
        timeZone: TZ,
      }),
    ).toBeGreaterThanOrEqual(1);
  });

  it('GIVES NOTHING FOR A PERIOD THAT ENDED BEFORE THEY ARRIVED', () => {
    expect(
      proratedAllowance({
        fullAmount: 500,
        joinedAt: new Date('2026-08-11T06:00:00Z'), // Mordad
        periodYear: 1405,
        periodMonth: 4, // Tir, already closed
        timeZone: TZ,
      }),
    ).toBe(0);
  });
});
