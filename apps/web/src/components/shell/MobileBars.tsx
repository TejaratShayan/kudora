import { useState } from 'react';
import { NavLink } from 'react-router';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { useLocale } from '@/stores/ui';
import { formatKudos, numericFontClass } from '@/lib/format';
import { useEscape } from '@/lib/hooks';
import { Brand } from './Brand';
import { NavIcon } from './NavIcon';
import { NavRows } from './NavRows';
import { PanelSwitcher } from './PanelSwitcher';
import { LocaleSwitcher } from './LocaleSwitcher';
import { ThemeSwitcher } from './ThemeSwitcher';
import { mobileTabs, type NavGroup } from '@/app/panels';
import { useSessionStore, type Panel } from '@/stores/session';
import type { MeBundle } from '@/data/types';

interface MobileBarsProps {
  panel: Panel;
  groups: NavGroup[];
  me: MeBundle | undefined;
  /** The current screen's title, shown in the top bar beside the mark. */
  title: string;
}

/**
 * The phone shell: a top bar with the two balances, and a bottom tab bar.
 *
 * Café staff get neither balance here, exactly as they get no balance card in
 * the sidebar. It is the same absent branch for the same reason — the counter
 * device is public, and a balance on it is somebody's private information on a
 * screen strangers can read over.
 */
export function MobileBars({ panel, groups, me, title }: MobileBarsProps) {
  const { t } = useTranslation();
  const locale = useLocale();
  const mono = numericFontClass(locale);
  const [moreOpen, setMoreOpen] = useState(false);
  const logout = useSessionStore((s) => s.logout);

  const { tabs, overflow } = mobileTabs(groups);
  const isCafe = panel === 'cafe';

  useEscape(() => setMoreOpen(false), moreOpen);

  return (
    <>
      <header className="flex items-center gap-3 border-b border-line-2 bg-surface-alt px-4 py-3.5 md:hidden">
        <Brand panel={panel} compact />
        <span className="min-w-0 flex-1 truncate text-md font-semibold text-ink">{title}</span>

        {!isCafe && me?.wallet && (
          <span className={cn('flex shrink-0 flex-col items-end text-sm leading-tight', mono)}>
            <bdi className="text-warn">{formatKudos(me.wallet.givingBalance, locale)}</bdi>
            <bdi className="text-accent-strong">{formatKudos(me.wallet.earnedBalance, locale)}</bdi>
          </span>
        )}
      </header>

      {/*
        Rendered as a sibling of the tab bar rather than inside it: a sheet
        nested in a `position: fixed` bar inherits its stacking context, and the
        backdrop would then paint over the page but under the bar it came from.
      */}
      {moreOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <button
            type="button"
            aria-label={t('common.close')}
            onClick={() => setMoreOpen(false)}
            className="absolute inset-0 bg-scrim"
          />
          <div className="absolute inset-x-0 bottom-0 max-h-[76dvh] overflow-y-auto rounded-t-device bg-surface-alt px-4 pt-5 pb-24 shadow-sheet">
            <NavRows groups={groups} onNavigate={() => setMoreOpen(false)} />
            {/*
              All three switchers, all `block`.

              THEME WAS MISSING ENTIRELY: the sheet had panel and language but no
              theme, so dark mode was unreachable on a phone — the control exists
              only in the desktop sidebar, which never renders below `md`.

              And `block` matters here even though these sit in a column. The
              column is `items-stretch`, so a content-width `inline-flex` track
              gets stretched to full width while its SEGMENTS stay small — a
              full-width groove with the buttons huddled at one end, which is
              exactly what the language row looked like.
            */}
            <div className="mt-5 flex flex-col gap-2.5 border-t border-line-2 pt-4">
              <PanelSwitcher current={panel} />
              <LocaleSwitcher block />
              <ThemeSwitcher block />
              <button
                type="button"
                onClick={() => void logout()}
                className="pressable mt-1 flex min-h-11 items-center gap-2 rounded-control px-1 text-start text-base font-semibold text-muted-2 hover:text-danger"
              >
                <NavIcon name="signOut" size={18} />
                {t('auth.signOut')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/*
        `pb-[calc(...+safe-area)]` rather than a flat padding: on a phone with a
        home indicator the bottom 34px belong to the system, and a bar that ends
        at the viewport edge puts its tap targets underneath it.
      */}
      <nav
        className="fixed inset-x-0 bottom-0 z-50 flex gap-1 border-t border-line-2 bg-surface-alt px-2 pt-1.5 md:hidden"
        style={{ paddingBottom: 'calc(0.5rem + env(safe-area-inset-bottom))' }}
      >
        {tabs.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end ?? false}
            onClick={() => setMoreOpen(false)}
            className={({ isActive }) =>
              cn(
                // 44px minimum, and `flex-1` so the targets tile the bar with no
                // dead gaps between them.
                'flex min-h-13 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg px-0.5 py-1',
                'text-2xs font-semibold',
                isActive ? 'bg-accent-strong text-on-accent' : 'text-muted',
              )
            }
          >
            <NavIcon name={item.key} />
            {/* The label stays. An icon-only bar asks people to learn a private
                alphabet, and "wall" and "give" have no guessable glyph. */}
            <span className="w-full truncate text-center leading-tight">
              {t(`nav.${item.key}`)}
            </span>
          </NavLink>
        ))}

        {overflow.length > 0 && (
          <button
            type="button"
            onClick={() => setMoreOpen((open) => !open)}
            aria-expanded={moreOpen}
            className={cn(
              'flex min-h-13 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg px-0.5 py-1',
              'text-2xs font-semibold',
              moreOpen ? 'bg-accent-strong text-on-accent' : 'text-muted',
            )}
          >
            <NavIcon name="more" />
            <span className="w-full truncate text-center leading-tight">{t('nav.more')}</span>
          </button>
        )}
      </nav>
    </>
  );
}
