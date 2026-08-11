import { describe, expect, it } from 'vitest';

import {
  clampJalaliDay,
  fromJalali,
  jalaliMonthLength,
  toJalali,
  type JalaliParts,
} from './jalali.js';

/**
 * Calendar conversion, pinned against known dates.
 *
 * These are the cases where a hand-rolled leap rule goes wrong: Nowruz across a
 * leap boundary, the last day of Esfand, and the 33-year cycle's irregular
 * breaks. The implementation asks ICU rather than encoding the rule, so what is
 * really being tested is that the inversion converges on the right day — which is
 * the half that can be wrong.
 */

const iso = (date: Date): string => date.toISOString().slice(0, 10);

/** Verified against the Iranian civil calendar. */
const KNOWN: readonly [JalaliParts, string][] = [
  [{ year: 1403, month: 1, day: 1 }, '2024-03-20'], // Nowruz 1403
  [{ year: 1404, month: 1, day: 1 }, '2025-03-21'], // Nowruz 1404
  [{ year: 1405, month: 1, day: 1 }, '2026-03-21'], // Nowruz 1405
  [{ year: 1403, month: 12, day: 30 }, '2025-03-20'], // last day of a leap year
  [{ year: 1404, month: 5, day: 20 }, '2025-08-11'],
  [{ year: 1399, month: 12, day: 30 }, '2021-03-20'], // 1399 was long
  [{ year: 1370, month: 7, day: 1 }, '1991-09-23'],
];

describe('jalali ↔ gregorian', () => {
  it.each(KNOWN)('converts %o both ways', (jalali, gregorian) => {
    expect(iso(fromJalali(jalali))).toBe(gregorian);
    expect(toJalali(new Date(`${gregorian}T09:00:00Z`))).toEqual(jalali);
  });

  it('round-trips every day of a leap year', () => {
    // 1403 is a leap year (30 Esfand exists). Walking it end to end is the
    // cheapest way to catch an off-by-one that only shows up mid-year.
    for (let month = 1; month <= 12; month++) {
      const length = jalaliMonthLength(1403, month);
      for (let day = 1; day <= length; day++) {
        const parts = { year: 1403, month, day };
        expect(toJalali(fromJalali(parts))).toEqual(parts);
      }
    }
  });

  it('round-trips every day of a common year', () => {
    for (let month = 1; month <= 12; month++) {
      const length = jalaliMonthLength(1404, month);
      for (let day = 1; day <= length; day++) {
        const parts = { year: 1404, month, day };
        expect(toJalali(fromJalali(parts))).toEqual(parts);
      }
    }
  });

  it('knows which years have a 30th of Esfand', () => {
    expect(jalaliMonthLength(1403, 12)).toBe(30);
    expect(jalaliMonthLength(1404, 12)).toBe(29);
    expect(jalaliMonthLength(1399, 12)).toBe(30);
  });

  it('has fixed-length months everywhere except Esfand', () => {
    for (let month = 1; month <= 6; month++) expect(jalaliMonthLength(1404, month)).toBe(31);
    for (let month = 7; month <= 11; month++) expect(jalaliMonthLength(1404, month)).toBe(30);
  });

  it('clamps rather than rolling over into the next month', () => {
    // 31 Farvardin → Mehr must become 30 Mehr, not 1 Aban. Rolling over is how a
    // survey silently opens a day later than the admin typed.
    expect(clampJalaliDay({ year: 1404, month: 7, day: 31 })).toEqual({
      year: 1404,
      month: 7,
      day: 30,
    });
    expect(clampJalaliDay({ year: 1404, month: 12, day: 30 })).toEqual({
      year: 1404,
      month: 12,
      day: 29,
    });
    expect(clampJalaliDay({ year: 1403, month: 12, day: 30 })).toEqual({
      year: 1403,
      month: 12,
      day: 30,
    });
  });

  it('reads a Tehran date, not a UTC one', () => {
    // 20:45 UTC is already the next day in Tehran (+03:30). A birthday entered in
    // Tehran must not display as the day before.
    expect(toJalali(new Date('2025-08-11T20:45:00Z'))).toEqual({
      year: 1404,
      month: 5,
      day: 21,
    });
  });
});
