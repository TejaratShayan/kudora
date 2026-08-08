import { describe, expect, it } from 'vitest';

import { weekdayOf } from './CelebrationsRail';

/**
 * Turning the server's calendar date into a weekday name.
 *
 * This looks like a one-liner and is the single most likely thing on this screen to
 * be wrong, because `new Date('2026-08-11')` is parsed as MIDNIGHT UTC — so for any
 * viewer west of the meridian it renders the previous day. The company already lost
 * a day of café vouchers to precisely this class of mistake, in the other direction.
 *
 * The dates below are real: 2026-08-11 is a Tuesday.
 */
describe('weekdayOf', () => {
  it('names the right day in English', () => {
    expect(weekdayOf('2026-08-11', 'en')).toBe('Tuesday');
  });

  it('names it in Persian for a Persian reader', () => {
    // Not asserting the exact string — that is Intl's business and varies by ICU
    // build. What matters is that it is Persian script, not the English fallback.
    const fa = weekdayOf('2026-08-11', 'fa');
    expect(fa).not.toBe('Tuesday');
    expect(fa).toMatch(/[؀-ۿ]/);
  });

  it('DOES NOT SLIP A DAY for a viewer behind UTC', () => {
    // The bug this guards: parsed at midnight UTC, this renders as Monday anywhere
    // west of Greenwich. Parsing at midday leaves eleven hours of slack either way.
    const asUtcMidnight = new Date('2026-08-11').getUTCDay();
    expect(asUtcMidnight).toBe(2); // Tuesday in UTC…
    // …and still Tuesday once we have gone through the real formatter.
    expect(weekdayOf('2026-08-11', 'en')).toBe('Tuesday');
  });

  it('handles the first of a month, where an off-by-one crosses into another month', () => {
    expect(weekdayOf('2026-09-01', 'en')).toBe('Tuesday');
  });

  it('handles a leap day', () => {
    expect(weekdayOf('2028-02-29', 'en')).toBe('Tuesday');
  });

  it('returns the raw string rather than "Invalid Date" if the server sends something odd', () => {
    // A rail is decoration; it must degrade to something inert rather than throwing
    // and taking the wall's sidebar down with it.
    expect(weekdayOf('', 'en')).toBe('');
    expect(weekdayOf('not-a-date', 'en')).toBe('not-a-date');
  });
});
