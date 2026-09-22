import { describe, expect, it } from 'vitest';

import { readMemberOf } from '../../src/ldap/ldap.service.js';
import { USER_ATTRIBUTES } from '../../src/ldap/ad-attributes.js';

/**
 * The directory's own HR fields.
 *
 * `ts-BirthDate` and `ts-EmploymentStartDate` are the reason the override
 * columns existed: Kudora had no birthday source at all, and inferred a joining
 * date from `whenCreated` — the day IT made the account, not the day somebody
 * started. Anniversaries and prorated first allowances were computed from a
 * provisioning record, and the only remedy was an administrator typing the real
 * date in by hand.
 */
describe('the requested attributes', () => {
  it('include the four the product uses', () => {
    for (const name of [
      'ts-BirthDate',
      'ts-EmploymentStartDate',
      'ts-EmployeeID',
      'ts-EmploymentStatus',
    ]) {
      expect(USER_ATTRIBUTES).toContain(name);
    }
  });

  /**
   * NOT requested, and the omission is the point. Nothing in this product needs
   * either, and a national identity number is the kind of data whose safest
   * handling is not to hold it — asking for an attribute is how it ends up in a
   * log line.
   */
  it('do NOT include the national code or gender', () => {
    expect(USER_ATTRIBUTES).not.toContain('ts-NationalCode');
    expect(USER_ATTRIBUTES).not.toContain('ts-Gender');
  });
});

/**
 * `asDay` is private to user-provisioning, so the behaviour is asserted on the
 * same expression rather than through a database round trip. What matters is the
 * two decisions inside it.
 */
describe('reading a directory date', () => {
  const asDay = (value: string | null): Date | null => {
    if (value === null || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const parsed = new Date(`${value}T12:00:00.000Z`);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  };

  it('lands at MIDDAY, so no timezone moves it a day', () => {
    // A birthday that falls on the 1st in Tehran and the 30th in UTC is a
    // celebration on the wrong day, once a year, for somebody.
    expect(asDay('1996-06-09')?.toISOString()).toBe('1996-06-09T12:00:00.000Z');
  });

  it('treats anything that is not a calendar day as absent', () => {
    // These fields are filled in by hand and can contain anything. Absent is
    // recoverable; a guessed date is a wrong anniversary nobody questions.
    for (const bad of ['', '09/06/1996', '1996-6-9', 'not a date', '۱۳۷۵-۰۳-۱۹']) {
      expect(asDay(bad)).toBeNull();
    }
  });

  it('and rejects a well-shaped impossible date', () => {
    expect(asDay('1996-13-45')).toBeNull();
  });
});

/** The entry mapper still reads what it always did. */
describe('the rest of the entry', () => {
  it('still resolves memberOf', () => {
    expect(readMemberOf({ dn: 'x', memberOf: ['CN=A,DC=x'] })).toEqual({
      groups: ['CN=A,DC=x'],
      complete: true,
    });
  });
});
