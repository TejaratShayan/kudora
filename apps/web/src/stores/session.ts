import { create } from 'zustand';

import { api } from '@/data/client';
import type { AuthSession, LoginInput, Role } from '@/data/types';

/**
 * The signed-in session, and the panel it puts you in.
 *
 * Roles are not cosmetic here: they select which of four separate route trees
 * the app mounts, what the sidebar contains, and — for café staff — what the
 * app is structurally incapable of rendering. The store is the single place
 * that maps a role set to a panel, so no screen has to ask "am I allowed".
 */

/** The four panels. One of these is chosen at sign-in and never guessed later. */
export type Panel = 'employee' | 'hr' | 'admin' | 'cafe';

export const PANEL_HOME: Record<Panel, string> = {
  employee: '/app',
  hr: '/hr',
  admin: '/admin',
  cafe: '/counter',
};

/**
 * Highest privilege wins, with one exception at the bottom.
 *
 * CAFE_OPERATOR is checked LAST and only when nothing else matched, because it
 * is a restriction rather than a promotion: an admin who also happens to hold
 * the café role is an admin, but a person who holds ONLY the café role must land
 * on the counter and must not be given an employee panel to wander into.
 */
export function panelFor(roles: readonly Role[]): Panel {
  if (roles.includes('SUPER_ADMIN')) return 'admin';
  if (roles.includes('HR_ADMIN')) return 'hr';
  if (roles.includes('EMPLOYEE') || roles.includes('TEAM_LEAD')) return 'employee';
  if (roles.includes('CAFE_OPERATOR')) return 'cafe';
  return 'employee';
}

/**
 * Which panels a person may reach at all.
 *
 * An admin can legitimately look at the employee wall, so the sidebar offers a
 * way across. A café operator can reach exactly one panel, and that is the hard
 * requirement the handoff states in bold: no balances, no profiles, no feed —
 * not hidden, absent.
 */
export function panelsFor(roles: readonly Role[]): Panel[] {
  if (roles.length === 1 && roles[0] === 'CAFE_OPERATOR') return ['cafe'];

  const panels: Panel[] = [];
  if (roles.includes('EMPLOYEE') || roles.includes('TEAM_LEAD')) panels.push('employee');
  if (roles.includes('HR_ADMIN') || roles.includes('SUPER_ADMIN')) panels.push('hr');
  if (roles.includes('SUPER_ADMIN')) panels.push('admin');
  if (roles.includes('CAFE_OPERATOR')) panels.push('cafe');
  return panels.length > 0 ? panels : ['employee'];
}

interface SessionState {
  session: AuthSession | null;
  /**
   * `true` until the one-shot restore at boot settles.
   *
   * Without it the router would see `session === null` on the first frame and
   * bounce a signed-in user to /login before their refresh cookie had been
   * exchanged — a redirect that flashes on every reload and loses whatever page
   * they had open.
   */
  restoring: boolean;
  error: string | null;
  pending: boolean;

  restore: () => Promise<void>;
  login: (input: LoginInput) => Promise<boolean>;
  logout: () => Promise<void>;
}

export const useSessionStore = create<SessionState>((set) => ({
  session: null,
  restoring: true,
  error: null,
  pending: false,

  restore: async () => {
    try {
      const session = await api.restoreSession();
      set({ session, restoring: false });
    } catch {
      // A failed restore is a signed-out visitor, not an error to show. The
      // login screen is the correct outcome and says everything it needs to.
      set({ session: null, restoring: false });
    }
  },

  login: async (input) => {
    set({ pending: true, error: null });
    try {
      const session = await api.login(input);
      set({ session, pending: false, restoring: false });
      return true;
    } catch {
      /**
       * One message for every failure, and no field-level detail.
       *
       * "No such user" versus "wrong password" tells an attacker which
       * usernames exist, and against a directory that locks accounts out it
       * also tells them which ones are worth locking. The server is careful
       * about this; the client must not undo it by being helpful.
       */
      set({ pending: false, error: 'invalid' });
      return false;
    }
  },

  logout: async () => {
    try {
      await api.logout();
    } finally {
      set({ session: null, error: null });
    }
  },
}));

/** The roles of the signed-in user, or an empty list when signed out. */
export const useRoles = (): readonly Role[] => useSessionStore((s) => s.session?.user.roles ?? []);
