import { useState } from 'react';
import { NavLink } from 'react-router';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { useLocale } from '@/stores/ui';
import { formatKudos, numericFontClass } from '@/lib/format';
import { useEscape } from '@/lib/hooks';
import { Brand } from './Brand';
import { NavRows } from './NavRows';
import { PanelSwitcher } from './PanelSwitcher';
import { LocaleSwitcher } from './LocaleSwitcher';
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
      <header className="flex items-center gap-3 border-b border-[#e6dfd6] bg-surface-alt px-4 py-3.5 md:hidden">
        <Brand panel={panel} compact />
        <span className="min-w-0 flex-1 truncate text-md font-semibold text-ink">{title}</span>

        {!isCafe && me && (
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
            <div className="mt-5 flex flex-col gap-3 border-t border-[#e6dfd6] pt-4">
              <PanelSwitcher current={panel} />
              <LocaleSwitcher />
              <button
                type="button"
                onClick={() => void logout()}
                className="pressable rounded-control py-2 text-start text-base font-semibold text-muted-2"
              >
                {t('auth.signOut')}
              </button>
            </div>
          </div>
        </div>
      )}

      <nav className="fixed inset-x-0 bottom-0 z-50 flex gap-1.5 border-t border-[#e6dfd6] bg-surface-alt px-2 pt-2 pb-2.5 md:hidden">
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
                'flex min-h-11 flex-1 items-center justify-center rounded-lg px-1 text-xs font-semibold',
                isActive ? 'bg-accent-strong text-on-accent' : 'text-[#6f675f]',
              )
            }
          >
            <span className="truncate">{t(`nav.${item.key}`)}</span>
          </NavLink>
        ))}

        {overflow.length > 0 && (
          <button
            type="button"
            onClick={() => setMoreOpen((open) => !open)}
            aria-expanded={moreOpen}
            className={cn(
              'flex min-h-11 flex-1 items-center justify-center rounded-lg px-1 text-xs font-semibold',
              moreOpen ? 'bg-accent-strong text-on-accent' : 'text-[#6f675f]',
            )}
          >
            {t('nav.more')}
          </button>
        )}
      </nav>
    </>
  );
}
