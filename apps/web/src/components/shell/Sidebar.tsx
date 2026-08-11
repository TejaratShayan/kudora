import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';

import { Avatar } from '@/components/Avatar';
import { Brand } from './Brand';
import { NavRows } from './NavRows';
import { BalanceCard } from './BalanceCard';
import { PanelSwitcher } from './PanelSwitcher';
import { LocaleSwitcher } from './LocaleSwitcher';
import { ThemeSwitcher } from './ThemeSwitcher';
import { useSessionStore } from '@/stores/session';
import type { Panel } from '@/stores/session';
import type { NavGroup } from '@/app/panels';
import type { MeBundle } from '@/data/types';

interface SidebarProps {
  panel: Panel;
  groups: NavGroup[];
  /** Absent for café staff — see below; also absent while `/me` is in flight. */
  me: MeBundle | undefined;
}

/**
 * The desktop sidebar: 236px, brand, balances, nav, and who you are.
 *
 * THE CAFÉ BRANCH IS THE POINT OF THIS COMPONENT. For café staff there is no
 * balance card and no person in the footer — it reads "Café counter · Scan
 * only" — because the panel runs on a shared device at a counter anyone can
 * walk up to. That is a hard requirement rather than a styling choice, and it is
 * implemented as an absent branch rather than a hidden one: there is no
 * `display: none` here that a stylesheet change could undo.
 */
export function Sidebar({ panel, groups, me }: SidebarProps) {
  const { t } = useTranslation();
  const session = useSessionStore((s) => s.session);
  const logout = useSessionStore((s) => s.logout);

  const isCafe = panel === 'cafe';

  return (
    /*
     * No scroller anywhere in here, and no height of its own.
     *
     * The first attempt at this kept the sidebar sticky with `max-h-dvh` and
     * `overflow-y-auto` so the nav stayed on screen. On a 1000px window the
     * employee panel's three nav groups plus the footer are taller than that,
     * so it grew its own scrollbar — the exact thing being removed. A rule that
     * only works when the content is short is not a rule.
     *
     * So the sidebar is simply as tall as what is in it and the PAGE scrolls.
     * The trade is real and worth stating: on a long feed the nav scrolls out of
     * view and getting back to it means scrolling up. On any screen tall enough
     * to show the sidebar — which is most of them — nothing changes.
     */
    <aside className="flex w-59 shrink-0 flex-col gap-4.5 border-e border-line-2 bg-surface-alt px-3.5 py-5">
      <Brand panel={panel} />

      {!isCafe && me && <BalanceCard me={me} />}

      {/*
       * No inner scroller, and no `flex-1` either.
       *
       * The nav used to be the growing element, which pushed the footer to the
       * bottom of the column — correct when the column was one viewport tall,
       * and wrong now that it is as tall as the feed beside it: the language and
       * theme controls ended up 1800px down the page. Everything sits directly
       * under the nav instead, so the whole sidebar is readable without
       * scrolling anywhere.
       */}
      <div>
        <NavRows groups={groups} />
      </div>

      <div className="flex flex-col gap-3 border-t border-line-2 pt-3.5">
        <PanelSwitcher current={panel} />
        <LocaleSwitcher />
        <ThemeSwitcher />

        {isCafe || !session ? (
          <div className="px-1">
            <p className="text-base font-semibold text-ink">{t('cafe.counterIdentity')}</p>
            <p className="text-xs text-muted-2">{t('cafe.scanOnly')}</p>
          </div>
        ) : (
          <Link
            to="/app/me"
            className="pressable flex items-center gap-2.5 rounded-control px-1 py-1 hover:bg-surface/70"
          >
            <Avatar user={{ ...session.user, avatarUrl: session.user.avatarUrl }} size={28} decorative />
            <span className="min-w-0">
              <span className="block truncate text-base font-semibold text-ink">
                {session.user.displayName}
              </span>
              <span className="block truncate text-xs text-muted-2">
                {session.user.title ?? t(`panel.${panel}`)}
              </span>
            </span>
          </Link>
        )}

        <button
          type="button"
          onClick={() => void logout()}
          className="pressable rounded-control px-1 py-1 text-start text-xs font-semibold text-muted-2 hover:text-ink"
        >
          {t('auth.signOut')}
        </button>
      </div>
    </aside>
  );
}
