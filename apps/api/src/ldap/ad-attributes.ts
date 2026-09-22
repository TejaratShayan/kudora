/**
 * Decoding the Active Directory attributes that are not plain strings.
 *
 * Each of these is somewhere a generic-LDAP implementation quietly gets AD wrong,
 * so they live in one file with the reasoning attached.
 */

/** Bits of `userAccountControl` we care about. */
export const UAC = {
  ACCOUNTDISABLE: 0x0002,
  LOCKOUT: 0x0010,
  PASSWD_NOTREQD: 0x0020,
  NORMAL_ACCOUNT: 0x0200,
  DONT_EXPIRE_PASSWORD: 0x1_0000,
} as const;

export function isDisabled(userAccountControl: number | null): boolean {
  // An entry with no readable UAC is treated as disabled. The bind account is
  // read-only and a missing value means we could not confirm the account is
  // enabled — the safe default when the question is "may this person log in".
  if (userAccountControl === null) return true;
  return (userAccountControl & UAC.ACCOUNTDISABLE) !== 0;
}

export function parseUserAccountControl(raw: unknown): number | null {
  if (typeof raw === 'number') return raw;
  if (typeof raw === 'string' && /^\d+$/.test(raw)) return Number(raw);
  if (Buffer.isBuffer(raw)) {
    const text = raw.toString('utf8');
    return /^\d+$/.test(text) ? Number(text) : null;
  }
  return null;
}

/**
 * `objectGUID` is a raw 16-byte binary value, and it is the ONLY stable identity in
 * the directory: the DN changes when a user is moved between OUs, and
 * `sAMAccountName` changes when someone is renamed (marriage, transliteration fix).
 * Both happen in this directory.
 *
 * Stored base64 to match the `User.ldapUid` column comment. Base64 rather than the
 * Microsoft `{xxxxxxxx-xxxx-...}` string form because that form requires the
 * little-endian byte swap of the first three fields, and a codebase that does the
 * swap in one place and not another ends up with two "stable" identities for one
 * person. Base64 of the raw bytes cannot be got half right.
 */
export function objectGuidToBase64(raw: unknown): string | null {
  const buffer = toBuffer(raw);
  if (buffer?.length !== 16) return null;
  return buffer.toString('base64');
}

/** The display form, for the admin UI and log lines. Never used as a key. */
export function objectGuidToString(raw: unknown): string | null {
  const buffer = toBuffer(raw);
  if (buffer?.length !== 16) return null;
  const hex = buffer.toString('hex');
  const at = (start: number, length: number): string => hex.slice(start * 2, (start + length) * 2);
  const swap = (segment: string): string =>
    (segment.match(/../g) ?? []).reverse().join('');
  // The first three fields are little-endian in the wire format; the last two are not.
  return [swap(at(0, 4)), swap(at(4, 2)), swap(at(6, 2)), at(8, 2), at(10, 6)].join('-');
}

function toBuffer(raw: unknown): Buffer | null {
  if (Buffer.isBuffer(raw)) return raw;
  if (raw instanceof Uint8Array) return Buffer.from(raw);
  if (typeof raw === 'string') {
    // ldapts hands back a latin1-decoded string unless the attribute is listed in
    // `explicitBufferAttributes`. Recovering the bytes from latin1 is lossless.
    return Buffer.from(raw, 'binary');
  }
  return null;
}

/**
 * AD generalized time: `20250331084527.0Z`.
 *
 * Used for `whenCreated`, which is a joiner's start date and therefore decides how
 * much of the current month's allowance they are prorated. Parsing it as a plain
 * `new Date(string)` silently yields Invalid Date.
 */
export function parseGeneralizedTime(raw: unknown): Date | null {
  if (typeof raw !== 'string') return null;
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\.(\d+))?(Z|[+-]\d{2}\d{2})?$/.exec(raw);
  if (!match) return null;

  const [, year, month, day, hour, minute, second, fraction, zone] = match;
  const ms = fraction === undefined ? 0 : Math.round(Number(`0.${fraction}`) * 1000);
  const base = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
    ms,
  );

  if (zone === undefined || zone === 'Z') return new Date(base);

  const sign = zone.startsWith('-') ? 1 : -1;
  const offsetMinutes = Number(zone.slice(1, 3)) * 60 + Number(zone.slice(3, 5));
  return new Date(base + sign * offsetMinutes * 60_000);
}

/**
 * Attributes requested from AD.
 *
 * `thumbnailPhoto` is deliberately absent: only ~11% of the directory has one, they
 * are tens of kilobytes each, and pulling them on every nightly sync of 140 entries
 * to discover 8 photos is wasteful. We record only whether one exists, which the
 * `thumbnailPhoto` presence filter answers without transferring the bytes.
 */
export const USER_ATTRIBUTES = [
  'objectGUID',
  'sAMAccountName',
  'userPrincipalName',
  'distinguishedName',
  'displayName',
  'cn',
  'givenName',
  'sn',
  'mail',
  'title',
  'department',
  'manager',
  'memberOf',
  'userAccountControl',
  'whenCreated',
  'preferredLanguage',
  /*
   * ── The directory's own HR fields ──────────────────────────────────────────
   *
   * Custom schema extensions on this forest, plain strings, single-valued, and
   * dates already in ISO `YYYY-MM-DD` — no generalizedTime parsing.
   *
   * The first two are the reason the override columns existed. Kudora had NO
   * birthday source at all, and inferred a joining date from `whenCreated` —
   * which is when the AD account was made, not when the person started. So
   * anniversaries and prorated first allowances were computed from an
   * IT provisioning date, and the only remedy was an administrator typing the
   * real one in by hand.
   *
   * Two more the directory carries are deliberately NOT requested:
   * `ts-NationalCode` and `ts-Gender`. Nothing in this product needs either, and
   * a national identity number is the kind of data whose safest handling is not
   * to hold it. Asking for an attribute is how it ends up in a log line.
   */
  'ts-BirthDate',
  'ts-EmploymentStartDate',
  'ts-EmployeeID',
  'ts-EmploymentStatus',
] as const;

/** Attributes that must come back as raw bytes rather than a decoded string. */
export const BINARY_ATTRIBUTES = ['objectGUID', 'objectSid', 'thumbnailPhoto'] as const;
