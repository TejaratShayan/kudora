import { NavLink } from 'react-router';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { NavIcon } from './NavIcon';
import { useLocale } from '@/stores/ui';
import { numericFontClass, formatNumber } from '@/lib/format';
import { useMe, useRedemptionQueue } from '@/data/queries';
import type { NavGroup } from '@/app/panels';

/**
 * The count on the reward queue row.
 *
 * It is its own component so the query lives with the one row that needs it —
 * mounting it in the sidebar would make every panel fetch the queue, including
 * the employee panel, which is not allowed to read it and would take a 403 on
 * every page load.
 */
function QueueBadge() {
  const locale = useLocale();
  const { data } = useRedemptionQueue('REQUESTED');
  const count = data?.length ?? 0;
  if (count === 0) return null;

  return (
    <span
      className={cn(
        'ms-auto rounded-pill bg-accent-strong px-1.5 py-0.5 text-2xs font-semibold text-on-accent',
        numericFontClass(locale),
      )}
    >
      {formatNumber(count, locale)}
    </span>
  );
}

/**
 * The unread-notifications pill, from a number the shell already fetched:
 * `/me` carries `unreadNotifications`, so this costs no extra request — unlike
 * the queue badge, which is its own query because only two panels may read it.
 */
function UnreadBadge() {
  const locale = useLocale();
  const { data } = useMe();
  const count = data?.unreadNotifications ?? 0;
  if (count === 0) return null;

  return (
    <span
      className={cn(
        'ms-auto rounded-pill bg-accent-strong px-1.5 py-0.5 text-2xs font-semibold text-on-accent',
        numericFontClass(locale),
      )}
    >
      {formatNumber(count, locale)}
    </span>
  );
}

/**
 * The nav rows, shared by the desktop sidebar and the mobile overflow sheet.
 *
 * Active is white-on-transparent with a hairline shadow rather than a filled
 * pill. In a sidebar that is already a tinted panel, a filled active row
 * competes with the balance card directly above it; lifting the active row out
 * of the tint says the same thing more quietly.
 */
export function NavRows({ groups, onNavigate }: { groups: NavGroup[]; onNavigate?: () => void }) {
  const { t } = useTranslation();

  return (
    <nav className="flex flex-col gap-5">
      {groups.map((group) => (
        <div key={group.key}>
          <p className="mb-1 px-2 pt-1.5 text-[10px] font-bold tracking-[0.09em] text-muted-3 uppercase">
            {t(`nav.group.${group.key}`)}
          </p>
          <ul className="flex flex-col gap-0.5">
            {group.items.map((item) => (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  end={item.end ?? false}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    cn(
                      'flex items-center gap-2 rounded-[9px] px-2.5 py-2 text-base',
                      'pressable',
                      isActive
                        ? 'bg-surface font-semibold text-ink shadow-nav'
                        : 'font-medium text-muted hover:bg-surface/60 hover:text-ink',
                    )
                  }
                >
                  {/* The same glyph the mobile tab bar uses, so the two
                      navigations read as one thing rather than two. */}
                  <NavIcon name={item.key} size={18} />
                  <span className="min-w-0 flex-1 truncate">{t(`nav.${item.key}`)}</span>
                  {item.badge === 'queue' && <QueueBadge />}
                  {item.badge === 'unread' && <UnreadBadge />}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}
