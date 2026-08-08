/**
 * Which directory entries are actually people.
 *
 * The live directory returns 140 enabled `person` objects. Only 72 are employees.
 * The other 68 are 43 service accounts, 12 guests, 11 Exchange `HealthMailbox`
 * objects and 2 entries in `OU=Disabled-Users`. Syncing them would give a monitoring
 * robot a monthly Kudos allowance, a wallet, a leaderboard position and a place in
 * the per-head-count normalisation that small teams win on.
 *
 * These rules are ported verbatim from `infra/ldap/export-from-ad.mjs`, which
 * generates the offline OpenLDAP bootstrap from the same directory. They MUST stay
 * identical: if the exporter and the sync disagree about who is a person, the
 * offline fixture and production have different rosters and every local test of the
 * sync is meaningless.
 *
 * DUPLICATION NOTE: the exporter is a plain `.mjs` script under `infra/`, outside
 * the TypeScript build, so it cannot import this file today. The shared home for
 * both is `packages/shared` — see the milestone report.
 */

/**
 * Non-human accounts that live in human OUs and do carry a `givenName`, so the
 * structural rules below miss them. Matched case-insensitively on sAMAccountName.
 */
export const SERVICE_ACCOUNT_NAMES: ReadonlySet<string> = new Set([
  'infra',
  'ise',
  'adfs',
  'taskbot',
  'task_bot',
  'operations',
  'simorgh',
  'administrator',
  'guest',
  'krbtgt',
  'ldap',
  'devtsh',
  'matt',
]);

export const ENTRY_KINDS = [
  'employee',
  'no-uid',
  'exchange-system',
  'service-account',
  'disabled-ou',
  'guest',
  'out-of-scope',
  'incomplete-person',
] as const;

export type EntryKind = (typeof ENTRY_KINDS)[number];

export interface ClassifiableEntry {
  readonly dn: string;
  readonly samAccountName: string | null;
  readonly givenName: string | null;
  readonly sn: string | null;
}

/**
 * Order matters and is not arbitrary — the checks run from most structural
 * (where the object lives) to most heuristic (does it look like a person).
 */
export function classifyEntry(entry: ClassifiableEntry): EntryKind {
  const dn = entry.dn;
  const name = (entry.samAccountName ?? '').trim();

  if (name.length === 0) return 'no-uid';
  if (/CN=Microsoft Exchange System Objects/i.test(dn)) return 'exchange-system';
  if (/^HealthMailbox/i.test(name)) return 'exchange-system';
  if (/OU=Extra-Users/i.test(dn)) return 'service-account';
  if (/OU=Disabled-Users/i.test(dn)) return 'disabled-ou';
  if (/OU=Guests/i.test(dn)) return 'guest';
  if (SERVICE_ACCOUNT_NAMES.has(name.toLowerCase())) return 'service-account';
  // Employees all live under OU=Clients-Users. Anything outside it is
  // infrastructure, however person-shaped it looks.
  if (!/OU=Clients-Users/i.test(dn)) return 'out-of-scope';
  // A person the directory does not model as a person: no given name or surname
  // means we cannot address them, so we do not create an account for them.
  if (entry.givenName === null || entry.givenName.length === 0) return 'incomplete-person';
  if (entry.sn === null || entry.sn.length === 0) return 'incomplete-person';

  return 'employee';
}

export type ClassificationTally = Record<EntryKind, number>;

export function emptyTally(): ClassificationTally {
  return Object.fromEntries(ENTRY_KINDS.map((k) => [k, 0])) as ClassificationTally;
}
