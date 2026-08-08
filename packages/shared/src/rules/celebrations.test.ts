import { describe, expect, it } from 'vitest';

import {
  CELEBRATION_DEFAULTS,
  anniversaryGrantAmount,
  birthdayPeriodKey,
  anniversaryPeriodKey,
  effectiveDate,
  isBirthdayOn,
  localCalendarDate,
  yearsOfServiceOn,
} from './celebrations.js';

const TEHRAN = 'Asia/Tehran';

/**
 * These rules decide when the company creates coins from nothing, so the edge cases
 * are the point: timezone boundaries, leap days, and the year a person joined.
 */
describe('localCalendarDate', () => {
  it('uses the company timezone, not the server timezone', () => {
    // 21:00 UTC on 4 Aug is already 00:30 on 5 Aug in Tehran (+03:30).
    expect(localCalendarDate(new Date('2026-08-04T21:00:00Z'), TEHRAN)).toEqual({
      year: 2026,
      month: 8,
      day: 5,
    });
  });

  it('does not roll the date over early in the UTC day', () => {
    expect(localCalendarDate(new Date('2026-08-04T10:00:00Z'), TEHRAN)).toEqual({
      year: 2026,
      month: 8,
      day: 4,
    });
  });

  it('agrees with UTC when the company timezone is UTC', () => {
    expect(localCalendarDate(new Date('2026-08-04T21:00:00Z'), 'UTC')).toEqual({
      year: 2026,
      month: 8,
      day: 4,
    });
  });
});

describe('effectiveDate', () => {
  const directory = new Date('1990-03-15T00:00:00Z');
  const admin = new Date('1990-04-20T00:00:00Z');

  it('prefers an admin override over the directory value', () => {
    expect(effectiveDate(directory, admin)).toEqual(admin);
  });

  it('falls back to the directory value when there is no override', () => {
    expect(effectiveDate(directory, null)).toEqual(directory);
  });

  it('returns null when neither exists — 42% of the directory is incomplete', () => {
    expect(effectiveDate(null, null)).toBeNull();
  });

  it('lets an override supply a date the directory never had', () => {
    expect(effectiveDate(null, admin)).toEqual(admin);
  });
});

describe('isBirthdayOn', () => {
  const birthday = new Date('1990-08-05T00:00:00Z');

  it('matches on the month and day, ignoring the birth year', () => {
    expect(isBirthdayOn(birthday, new Date('2026-08-05T09:00:00Z'), TEHRAN)).toBe(true);
  });

  it('does not match the day before', () => {
    expect(isBirthdayOn(birthday, new Date('2026-08-04T09:00:00Z'), TEHRAN)).toBe(false);
  });

  it('uses the company timezone for "today" — the 3.5h offset decides the day', () => {
    // 21:00 UTC on 4 Aug is already 5 Aug in Tehran, so it IS the birthday there.
    expect(isBirthdayOn(birthday, new Date('2026-08-04T21:00:00Z'), TEHRAN)).toBe(true);
    expect(isBirthdayOn(birthday, new Date('2026-08-04T21:00:00Z'), 'UTC')).toBe(false);
  });

  it('celebrates a 29 February birthday on 28 February in a non-leap year', () => {
    const leapling = new Date('1992-02-29T00:00:00Z');
    expect(isBirthdayOn(leapling, new Date('2026-02-28T09:00:00Z'), TEHRAN)).toBe(true);
    expect(isBirthdayOn(leapling, new Date('2026-03-01T09:00:00Z'), TEHRAN)).toBe(false);
  });

  it('celebrates a 29 February birthday on the 29th when the year has one', () => {
    const leapling = new Date('1992-02-29T00:00:00Z');
    expect(isBirthdayOn(leapling, new Date('2028-02-29T09:00:00Z'), TEHRAN)).toBe(true);
    // ...and not also on the 28th, or they would be paid twice in a leap year.
    expect(isBirthdayOn(leapling, new Date('2028-02-28T09:00:00Z'), TEHRAN)).toBe(false);
  });

  it('returns false for a missing birthday rather than throwing', () => {
    expect(isBirthdayOn(null, new Date('2026-08-05T09:00:00Z'), TEHRAN)).toBe(false);
  });
});

describe('yearsOfServiceOn', () => {
  const joined = new Date('2020-08-05T08:00:00Z');

  it('is 0 on the day someone joins — a joiner is not an anniversary', () => {
    expect(yearsOfServiceOn(joined, new Date('2020-08-05T12:00:00Z'), TEHRAN)).toBe(0);
  });

  it('is 1 on the first anniversary', () => {
    expect(yearsOfServiceOn(joined, new Date('2021-08-05T12:00:00Z'), TEHRAN)).toBe(1);
  });

  it('is still 0 the day before the first anniversary', () => {
    expect(yearsOfServiceOn(joined, new Date('2021-08-04T12:00:00Z'), TEHRAN)).toBe(0);
  });

  it('counts whole years only', () => {
    expect(yearsOfServiceOn(joined, new Date('2026-08-05T12:00:00Z'), TEHRAN)).toBe(6);
    expect(yearsOfServiceOn(joined, new Date('2026-08-04T12:00:00Z'), TEHRAN)).toBe(5);
  });

  it('never returns a negative figure for a future start date', () => {
    expect(yearsOfServiceOn(joined, new Date('2019-01-01T12:00:00Z'), TEHRAN)).toBe(0);
  });
});

describe('anniversaryGrantAmount', () => {
  const cfg = {
    baseAmount: 100,
    perYearAmount: 25,
    yearTable: {} as Record<string, number>,
  };

  it('pays base + perYear × years', () => {
    expect(anniversaryGrantAmount(1, cfg)).toBe(125);
    expect(anniversaryGrantAmount(4, cfg)).toBe(200);
  });

  it('lets an explicit year-table entry override the formula', () => {
    const withTable = { ...cfg, yearTable: { '5': 1000, '10': 2500 } };
    expect(anniversaryGrantAmount(5, withTable)).toBe(1000);
    expect(anniversaryGrantAmount(10, withTable)).toBe(2500);
    // Years without an entry still use the formula.
    expect(anniversaryGrantAmount(6, withTable)).toBe(250);
  });

  it('pays nothing at year 0 — joining is not an anniversary', () => {
    expect(anniversaryGrantAmount(0, cfg)).toBe(0);
  });

  it('returns a whole number of Kudos for any configuration', () => {
    const odd = { baseAmount: 33, perYearAmount: 7, yearTable: {} };
    for (let y = 1; y <= 20; y++) {
      expect(Number.isInteger(anniversaryGrantAmount(y, odd))).toBe(true);
    }
  });

  it('never returns a negative amount even if misconfigured', () => {
    const bad = { baseAmount: -500, perYearAmount: -10, yearTable: {} };
    expect(anniversaryGrantAmount(3, bad)).toBe(0);
  });

  it('supports announce-without-paying via a zero amount', () => {
    const zero = { baseAmount: 0, perYearAmount: 0, yearTable: {} };
    expect(anniversaryGrantAmount(5, zero)).toBe(0);
  });
});

describe('period keys — the idempotency unit', () => {
  it('keys a birthday by the calendar year in company time', () => {
    expect(birthdayPeriodKey(new Date('2026-08-05T09:00:00Z'), TEHRAN)).toBe('2026');
  });

  it('rolls the birthday key at local new year, not UTC new year', () => {
    // 21:00 UTC on 31 Dec 2026 is already 2027 in Tehran.
    expect(birthdayPeriodKey(new Date('2026-12-31T21:00:00Z'), TEHRAN)).toBe('2027');
    expect(birthdayPeriodKey(new Date('2026-12-31T21:00:00Z'), 'UTC')).toBe('2026');
  });

  it('keys an anniversary by the years of service, not the calendar year', () => {
    // Distinct per milestone, so a 5th and 6th anniversary cannot collide.
    expect(anniversaryPeriodKey(5)).toBe('y5');
    expect(anniversaryPeriodKey(6)).toBe('y6');
  });
});

describe('CELEBRATION_DEFAULTS', () => {
  it('ships enabled with sane whole-Kudo amounts', () => {
    expect(CELEBRATION_DEFAULTS.enabled).toBe(true);
    expect(Number.isInteger(CELEBRATION_DEFAULTS.birthdayGrantAmount)).toBe(true);
    expect(Number.isInteger(CELEBRATION_DEFAULTS.anniversaryBaseAmount)).toBe(true);
    expect(Number.isInteger(CELEBRATION_DEFAULTS.anniversaryPerYearAmount)).toBe(true);
  });
});
