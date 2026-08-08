import { NavLink } from 'react-router';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { Button } from '@/components/primitives/Button';
import { Avatar } from '@/components/Avatar';
import { useMe } from '@/data/queries';
import { useUiStore } from '@/stores/ui';

import { HeaderWallet } from './HeaderWallet';
import { NotificationBell } from './NotificationBell';
import { ThemeSwitcher } from './ThemeSwitcher';
import { LocaleSwitcher } from './LocaleSwitcher';
import { CommandHint } from './CommandHint';

const LINKS = [
  { to: '/', key: 'nav.wall', end: true },
  { to: '/leaderboard', key: 'nav.leaderboard', end: false },
  { to: '/rewards', key: 'nav.rewards', end: false },
  { to: '/explorer', key: 'nav.explorer', end: false },
] as const;

/**
 * Shown only to the people who can use it.
 *
 * The route itself is not protected by this — the server is, and the page renders a
 * plain "you do not have access" for anyone who reaches it directly. Hiding the link
 * is about not offering a door that does not open, which is a different concern from
 * locking it.
 */
const ADMIN_LINK = { to: '/admin', key: 'admin.title', end: false } as const;

/**
 * The app shell's header.
 *
 * It carries the four things that must be reachable from every route: the
 * ambient Coin Column (behind the wallet button — see HeaderWallet for why it
 * is a popover and not inline), the notification bell, the ⌘K affordance, and
 * the locale + theme switchers, which really do flip `dir` and `data-theme` on
 * <html> rather than swapping a class on a subtree.
 *
 * Nav is a plain landmark with NavLinks; the active link is marked with
 * `aria-current` by React Router, and given a marigold underline rather than a
 * marigold fill so nothing in the chrome competes with the coin column.
 */
export function Header() {
  const { t } = useTranslation();
  const { data: me } = useMe();
  const openComposer = useUiStore((s) => s.openComposer);

  return (
    <header className="bg-canvas/85 sticky top-0 z-30 border-b border-border backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-[1440px] items-center gap-3 px-3 sm:px-5">
        <NavLink
          to="/"
          className="flex shrink-0 items-center gap-2 rounded-chip px-1 py-1 font-semibold"
        >
          <span
            aria-hidden="true"
            className="coin-disc inline-block"
            style={{ width: 20, height: 20 }}
          />
          <span className="hidden text-lg sm:inline">{t('app.name')}</span>
        </NavLink>

        <nav aria-label={t('a11y.mainNavigation')} className="hidden min-w-0 items-center md:flex">
          {[
            ...LINKS,
            ...(me?.user.roles.some((r) => r === 'SUPER_ADMIN' || r === 'HR_ADMIN')
              ? [ADMIN_LINK]
              : []),
          ].map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              end={link.end}
              className={({ isActive }) =>
                cn(
                  'relative rounded-chip px-3 py-2 text-sm transition-colors',
                  isActive ? 'text-text font-medium' : 'text-text-muted hover:text-text',
                )
              }
            >
              {({ isActive }) => (
                <>
                  {t(link.key)}
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-3 -bottom-[13px] h-0.5 rounded-chip bg-marigold"
                    />
                  )}
                </>
              )}
            </NavLink>
          ))}
        </nav>

        <div className="flex-1" />

        <CommandHint />

        {me && (
          <HeaderWallet
            total={me.period.defaultAmount}
            remaining={me.wallet.givingBalance}
            // Not minus heldBalance: a hold already debited the earned wallet.
            earned={me.wallet.earnedBalance}
            closesAt={me.period.closesAt}
            denomination={me.settings.coinDenomination}
          />
        )}

        <NotificationBell />
        <ThemeSwitcher />
        <LocaleSwitcher />

        <Button variant="primary" size="md" onClick={() => openComposer()} className="hidden sm:inline-flex">
          {t('header.give')}
        </Button>
        <Button
          variant="primary"
          size="sm"
          onClick={() => openComposer()}
          aria-label={t('header.give')}
          className="sm:hidden"
        >
          {t('header.giveShort')}
        </Button>

        {me && (
          <NavLink to={`/people/${me.user.id}`} className="rounded-coin">
            <Avatar user={me.user} size={32} />
          </NavLink>
        )}
      </div>
    </header>
  );
}
