import type { Panel } from '@/stores/session';

/**
 * The navigation, per panel.
 *
 * Roles change the navigation, the landing screen and what data is visible.
 * They are not cosmetic, and this table is the whole of that decision — a screen
 * never asks "which role am I", it is simply not mounted for the wrong one.
 *
 * `to` values are absolute so the sidebar can be rendered by a shell that does
 * not know which panel's routes are underneath it.
 */

export interface NavItem {
  to: string;
  /** i18n key under `nav.` */
  key: string;
  /** Marks the item as the panel's index route, which must match exactly. */
  end?: boolean;
  /** Renders a live count pill. */
  badge?: 'queue' | 'unread';
}

export interface NavGroup {
  /** i18n key under `nav.group.` */
  key: string;
  items: NavItem[];
}

export const PANEL_NAV: Record<Panel, NavGroup[]> = {
  employee: [
    {
      key: 'you',
      items: [
        { to: '/app', key: 'wall', end: true },
        { to: '/app/give', key: 'give' },
        { to: '/app/me', key: 'profile' },
        { to: '/app/celebrations', key: 'celebrations' },
        { to: '/app/notifications', key: 'notifications', badge: 'unread' },
      ],
    },
    {
      key: 'explore',
      items: [
        { to: '/app/people', key: 'people' },
        { to: '/app/leaderboard', key: 'leaderboards' },
        { to: '/app/surveys', key: 'surveys' },
        /**
         * The one screen not in the handoff. It predates it, it is a real
         * product surface — who recognises whom, as a graph — and "Explore" is
         * exactly the group it belongs in, so it is kept rather than deleted.
         */
        { to: '/app/explorer', key: 'explorer' },
      ],
    },
    {
      key: 'store',
      items: [
        { to: '/app/rewards', key: 'rewards' },
        { to: '/app/cafe', key: 'cafe' },
      ],
    },
  ],

  hr: [
    {
      key: 'manage',
      items: [
        { to: '/hr', key: 'queue', end: true, badge: 'queue' },
        { to: '/hr/catalogue', key: 'catalogue' },
        { to: '/hr/vendors', key: 'vendors' },
        { to: '/hr/celebrations', key: 'celebrations' },
        // The staff list. In "Manage" rather than "Explore" because it is the one
        // HR screen that CHANGES a person's record.
        { to: '/hr/personnel', key: 'personnel' },
      ],
    },
    {
      key: 'explore',
      items: [
        { to: '/hr/leaderboard', key: 'leaderboards' },
        { to: '/hr/wall', key: 'wall' },
      ],
    },
  ],

  /**
   * The admin panel is the only one with THREE groups, and the split is the
   * point: "Manage" is work that arrives (a queue), "Configure" is the rules
   * themselves, and "Explore" is looking rather than changing. An administrator
   * opening this app is almost always doing exactly one of those three things.
   */
  admin: [
    {
      key: 'manage',
      items: [
        { to: '/admin', key: 'settings', end: true },
        { to: '/admin/queue', key: 'queue', badge: 'queue' },
        // Money that leaves the company, so it sits in "Manage" beside the other
        // queue rather than in "Configure" — it is work that arrives, not a rule.
        { to: '/admin/payouts', key: 'payouts' },
      ],
    },
    {
      key: 'configure',
      items: [
        { to: '/admin/labels', key: 'labels' },
        { to: '/admin/catalogue', key: 'catalogue' },
        { to: '/admin/vendors', key: 'vendors' },
        { to: '/admin/surveys', key: 'surveysAdmin' },
        { to: '/admin/allowances', key: 'allowances' },
        { to: '/admin/moderation', key: 'moderation' },
        { to: '/admin/access', key: 'access' },
        /**
         * "Configure" and not "Manage": a staff list is a standing reference an
         * administrator corrects occasionally, not work that arrives in a queue.
         * It sits under `access` because the two are read together — access says
         * which AD group maps to a role, this says who ended up with one.
         */
        { to: '/admin/personnel', key: 'personnel' },
      ],
    },
    {
      key: 'explore',
      items: [
        { to: '/admin/leaderboard', key: 'leaderboards' },
        /**
         * "Explore" rather than "Manage": the change log is the one admin screen
         * that cannot change anything. It records what the other twelve did.
         */
        { to: '/admin/changelog', key: 'changelog' },
      ],
    },
  ],

  /**
   * Three items, and the shortness is still the feature.
   *
   * This panel runs on a shared counter device that anybody can walk up to, so
   * every screen it can reach is a screen a stranger can read. It grew from one
   * screen to three when the café gained a wallet, and the constraint was kept
   * rather than dropped: what the two new screens show is the SUPPLIER's own
   * money and its own sales — never an employee's balance, and never the café's
   * full bank account, which arrives masked from the server.
   *
   * The scanner stays first and stays the index route. It is what the device is
   * for; the money is what somebody checks once a week.
   */
  cafe: [
    {
      key: 'manage',
      items: [
        { to: '/counter', key: 'counter', end: true },
        { to: '/counter/wallet', key: 'counterWallet' },
        { to: '/counter/history', key: 'counterHistory' },
      ],
    },
  ],
};

/**
 * What the mobile bottom bar shows.
 *
 * A bottom bar with eight equal-width buttons gives each one 48px of a 390px
 * frame, which is under the tap-target floor and unreadable besides. The first
 * four items travel in the bar and the rest live behind "More" — chosen by
 * position rather than by a second list, so adding a nav item cannot silently
 * fall off the bottom of a phone.
 */
export const MOBILE_TAB_LIMIT = 4;

export function mobileTabs(groups: NavGroup[]): { tabs: NavItem[]; overflow: NavItem[] } {
  const all = groups.flatMap((g) => g.items);
  if (all.length <= MOBILE_TAB_LIMIT + 1) return { tabs: all, overflow: [] };
  return { tabs: all.slice(0, MOBILE_TAB_LIMIT), overflow: all.slice(MOBILE_TAB_LIMIT) };
}
