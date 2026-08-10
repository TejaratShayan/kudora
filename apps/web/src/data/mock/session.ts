/**
 * The mock's idea of "who is signed in".
 *
 * It used to hold only a ROLE SET, because the mock had one person and signing
 * in only chose which panel you landed in. That was enough for every screen
 * except the ones about two people — Servatjoo mode is the obvious one: throwing
 * an emoji at yourself is not a test of anything.
 *
 * So a demo account now names a fixture PERSON as well as a role set, and the
 * whole mock reads its identity from here rather than from a fixed constant.
 *
 * Against the real API none of this runs: identity comes from the directory and
 * roles are resolved server-side.
 */

import type { Role } from '../types';

export interface MockSession {
  /** Index into the fixture roster, 1-based, matching `SEEDS[n]`. */
  seed: number;
  roles: Role[];
}

/**
 * Demo accounts, and deliberately NOT the seeded `sAMAccountName`s.
 *
 * A login hint listing real directory usernames trains people to type a real
 * account into a form that accepts any password, and that habit outlives the
 * mock. These are obviously synthetic.
 */
export const DEMO_ACCOUNTS = [
  { username: 'employee', seed: 1, roles: ['EMPLOYEE'], label: 'امین علیزاده' },
  /**
   * Two more ordinary employees, which exist for exactly one reason: features
   * that need a second human. Sign in as one in this tab and the other in a
   * second tab, and throw something.
   */
  { username: 'nima', seed: 2, roles: ['EMPLOYEE'], label: 'نیما شفیعی‌نژاد' },
  { username: 'sara', seed: 3, roles: ['EMPLOYEE'], label: 'سارا موسوی' },
  { username: 'lead', seed: 17, roles: ['EMPLOYEE', 'TEAM_LEAD'], label: 'میلاد فرهادی' },
  { username: 'hr', seed: 7, roles: ['EMPLOYEE', 'HR_ADMIN'], label: 'الهام صادقی' },
  { username: 'admin', seed: 1, roles: ['EMPLOYEE', 'SUPER_ADMIN'], label: 'امین علیزاده' },
  /**
   * No EMPLOYEE role alongside it, and that is the point: a café operator is the
   * least privileged identity in the system and may burn a voucher and nothing
   * else. If this ever gains `'EMPLOYEE'`, the counter panel stops being a proof
   * that the restriction works.
   */
  { username: 'cafe', seed: 11, roles: ['CAFE_OPERATOR'], label: 'زهرا' },
] as const satisfies readonly (MockSession & { username: string; label: string })[];

const STORAGE_KEY = 'kudora.mock.session';

let signedIn: MockSession | null = read();

function read(): MockSession | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const candidate = parsed as Partial<MockSession>;
    if (typeof candidate.seed !== 'number' || !Array.isArray(candidate.roles)) return null;
    return { seed: candidate.seed, roles: candidate.roles };
  } catch {
    return null;
  }
}

/**
 * `sessionStorage`, not `localStorage`, and that is what makes two-person
 * testing work: session storage is PER TAB, so one browser can hold Nima in one
 * tab and Sara in another without either signing the other out.
 */
export function setMockSession(session: MockSession | null): void {
  signedIn = session;
  try {
    if (session === null) sessionStorage.removeItem(STORAGE_KEY);
    else sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  } catch {
    /* private mode — the session simply does not survive a reload */
  }
}

export function getMockSession(): MockSession | null {
  return signedIn;
}

/** `null` for an unknown username, which the caller turns into a 401. */
export function resolveDemoAccount(username: string): MockSession | null {
  const match = DEMO_ACCOUNTS.find((a) => a.username === username.trim().toLowerCase());
  return match ? { seed: match.seed, roles: [...match.roles] } : null;
}
