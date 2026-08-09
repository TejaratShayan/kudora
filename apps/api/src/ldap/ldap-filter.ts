/**
 * RFC 4515 filter escaping and safe template substitution.
 *
 * LDAP injection is a real vulnerability, not a theoretical one. `LDAP_SEARCH_FILTER`
 * is `(&(objectCategory=person)(objectClass=user)(sAMAccountName={{username}}))`.
 * Substituting a raw username of `*` turns that into a filter matching every user in
 * the domain, and the first entry returned becomes the account you authenticate as.
 * A username of `x)(objectClass=*` closes the intended clause and opens another.
 *
 * So there is exactly one way to build a filter in this codebase — `buildFilter` —
 * and the value always goes through `escapeFilterValue` first.
 */

/**
 * Escapes a value for use inside an LDAP filter, per RFC 4515 §3.
 *
 * The five characters the RFC requires (`\ * ( )` and NUL) plus every byte outside
 * printable ASCII, which is escaped as `\XX` hex on its UTF-8 bytes. The byte-level
 * escaping matters here: this is a Persian-first deployment, and a name written in
 * Persian is multi-byte. Escaping per JavaScript character rather than per UTF-8
 * byte produces a filter the DC silently fails to match.
 */
export function escapeFilterValue(value: string): string {
  const bytes = Buffer.from(value, 'utf8');
  let out = '';
  for (const byte of bytes) {
    switch (byte) {
      case 0x00: // NUL
      case 0x28: // (
      case 0x29: // )
      case 0x2a: // *
      case 0x5c: // \
        out += `\\${byte.toString(16).padStart(2, '0')}`;
        break;
      default:
        // Printable ASCII passes through; everything else (including all Persian
        // text) is hex-escaped byte by byte.
        out += byte >= 0x20 && byte <= 0x7e ? String.fromCharCode(byte) : `\\${byte.toString(16).padStart(2, '0')}`;
    }
  }
  return out;
}

/**
 * Escapes a value for use inside a distinguished name, per RFC 4514.
 *
 * Different rule set from filter escaping — used when matching `manager` DNs or
 * building a group membership filter, where the value is a DN component rather
 * than an attribute assertion.
 */
export function escapeDnValue(value: string): string {
  return value
    .replace(/([\\,+"<>;=])/g, '\\$1')
    .replace(/^ /, '\\ ')
    .replace(/ $/, '\\ ')
    .replace(/^#/, '\\#');
}

export class LdapFilterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LdapFilterError';
  }
}

/**
 * Characters Active Directory itself forbids in a `sAMAccountName`.
 *
 * Rejecting outright rather than relying on escaping alone is the belt to the
 * escaping's braces: a login containing any of these could not correspond to a real
 * account, so the only reason to send it is to probe the filter. Doing this before
 * the network call also keeps probe traffic off the domain controller.
 */
const FORBIDDEN_IN_SAM_ACCOUNT_NAME = /["/\\[\]:;|=,+*?<>@\s]/;

export function assertUsableSamAccountName(username: string): void {
  if (username.length === 0 || username.length > 104) {
    throw new LdapFilterError('Username length is outside what Active Directory allows');
  }
  if (FORBIDDEN_IN_SAM_ACCOUNT_NAME.test(username)) {
    throw new LdapFilterError('Username contains characters Active Directory does not allow');
  }
  // AD rejects a name that is entirely dots or spaces.
  if (/^[.\s]+$/.test(username)) {
    throw new LdapFilterError('Username is not a valid account name');
  }
}

/**
 * Strips the login forms people actually type back to a bare `sAMAccountName`.
 *
 * Employees are used to signing in to Windows as `TEJARATSHAYAN\a.alizadeh` or
 * `a.alizadeh@tejaratshayan.com`, and both are legitimate AD logon names. The
 * configured search filter matches `sAMAccountName`, so without this the product
 * tells a colleague their password is wrong when it is their habit that differs.
 *
 * Only the CONFIGURED domain is stripped. A suffix belonging to some other domain
 * is left in place, where `assertUsableSamAccountName` will reject it — silently
 * discarding an unknown domain would let `victim@other-domain` authenticate as the
 * local `victim`.
 */
export function normaliseLoginName(
  input: string,
  options: { domain: string; netbiosDomain: string },
): string {
  const trimmed = input.trim();

  const backslash = trimmed.indexOf('\\');
  if (backslash > 0) {
    const prefix = trimmed.slice(0, backslash);
    const rest = trimmed.slice(backslash + 1);
    if (
      prefix.toLowerCase() === options.netbiosDomain.toLowerCase() ||
      prefix.toLowerCase() === options.domain.toLowerCase()
    ) {
      return rest;
    }
    return trimmed;
  }

  const at = trimmed.lastIndexOf('@');
  if (at > 0) {
    const suffix = trimmed.slice(at + 1);
    if (suffix.toLowerCase() === options.domain.toLowerCase()) return trimmed.slice(0, at);
  }

  return trimmed;
}

const PLACEHOLDER = '{{username}}';

/**
 * Substitutes `{{username}}` in the configured filter template.
 *
 * The template is admin-configurable; the value never is. Note the substitution is
 * global — a template that mentions the placeholder twice (searching both
 * `sAMAccountName` and `userPrincipalName`, for instance) still works, and each
 * occurrence is escaped identically.
 */
export function buildFilter(template: string, username: string): string {
  if (!template.includes(PLACEHOLDER)) {
    throw new LdapFilterError(`Filter template is missing the ${PLACEHOLDER} placeholder`);
  }
  assertUsableSamAccountName(username);
  return template.split(PLACEHOLDER).join(escapeFilterValue(username));
}

/** `(&(a)(b))`, skipping empty clauses so callers can compose conditionally. */
export function and(...clauses: readonly (string | null | undefined)[]): string {
  const present = clauses.filter((c): c is string => typeof c === 'string' && c.length > 0);
  if (present.length === 0) throw new LdapFilterError('and() requires at least one clause');
  // `at(0)` with a fallback rather than `!`: one element is the only case that
  // reaches the true branch, but the compiler cannot see that and neither can a
  // reader six months from now.
  return present.length === 1 ? (present[0] ?? '') : `(&${present.join('')})`;
}

/**
 * The AD bitwise-AND matching rule (`LDAP_MATCHING_RULE_BIT_AND`).
 *
 * `userAccountControl` bit 2 is ACCOUNTDISABLE. Disabled accounts are NOT absent
 * from the directory — they are present with that bit set — so "not disabled" has
 * to be asked for explicitly. This is the single most common way a generic-LDAP
 * implementation lets a terminated employee keep logging in.
 */
export const UAC_BIT_AND = '1.2.840.113556.1.4.803';

export const NOT_DISABLED_CLAUSE = `(!(userAccountControl:${UAC_BIT_AND}:=2))`;
