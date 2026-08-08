import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';

import { cn } from '@/lib/cn';
import { Popover } from '@/components/primitives/Popover';
import { Skeleton } from '@/components/primitives/Skeleton';
import { Amount } from '@/components/primitives/Amount';
import { useNotifications, qk } from '@/data/queries';
import { api } from '@/data/client';
import { formatRelativeTime } from '@/lib/format';
import { useLocale } from '@/stores/ui';
import type { NotificationDto } from '@/data/types';

/**
 * Notification copy is derived from `type` + `payload`, never from a
 * server-rendered string — otherwise a Persian user would receive notifications
 * in whatever language the sender happened to be using.
 */
function useNotificationText(): (n: NotificationDto) => string {
  const { t } = useTranslation();
  return (n) => {
    switch (n.type) {
      case 'RECOGNITION_RECEIVED':
        return t('feed.title');
      case 'RECOGNITION_REACTED':
        return t('feed.addReaction');
      case 'ALLOWANCE_EXPIRING':
        return t('wallet.expiresNote');
      case 'BADGE_AWARDED':
        return t('profile.badgesHeading');
      default:
        return t('header.notifications');
    }
  };
}

export function NotificationBell() {
  const { t } = useTranslation();
  const locale = useLocale();
  const qc = useQueryClient();
  const { data, isPending } = useNotifications();
  const textFor = useNotificationText();

  const unread = (data ?? []).filter((n) => n.readAt === null).length;

  return (
    <Popover
      label={t('header.notifications')}
      className="w-80"
      trigger={(props) => (
        <button
          type="button"
          {...props}
          aria-label={
            unread > 0
              ? `${t('header.notifications')} — ${t('header.notificationsUnread', { count: unread })}`
              : t('header.notifications')
          }
          onClick={() => {
            props.onClick();
            if (unread > 0) {
              void api.markNotificationsRead().then(() => {
                void qc.invalidateQueries({ queryKey: qk.notifications });
                void qc.invalidateQueries({ queryKey: qk.me });
              });
            }
          }}
          className="relative inline-flex h-10 w-10 items-center justify-center rounded-chip border border-border text-text-muted transition-colors hover:border-border-strong hover:text-text"
        >
          <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
            <path
              d="M9 2.2a4.6 4.6 0 0 0-4.6 4.6v2.6L3.2 12.2h11.6L13.6 9.4V6.8A4.6 4.6 0 0 0 9 2.2Z"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            <path d="M7.2 14.4a1.9 1.9 0 0 0 3.6 0" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </svg>

          {unread > 0 && (
            /* Blush is the people/celebration accent; the badge is a person
               having done something, not an error. */
            <span
              aria-hidden="true"
              className="absolute -top-1 -end-1 flex h-4 min-w-4 items-center justify-center rounded-chip bg-blush px-1 text-[10px] font-semibold text-ink tabular"
            >
              {unread}
            </span>
          )}
        </button>
      )}
    >
      <h3 className="mb-2 text-sm font-semibold text-text">{t('header.notifications')}</h3>

      {isPending && (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-10 w-full rounded-card" />
          <Skeleton className="h-10 w-full rounded-card" />
        </div>
      )}

      {!isPending && (data ?? []).length === 0 && (
        <p className="py-6 text-center text-sm text-text-muted">{t('header.notificationsEmpty')}</p>
      )}

      <ul className="flex max-h-80 flex-col gap-1 overflow-y-auto">
        {(data ?? []).map((n) => (
          <li
            key={n.id}
            className={cn(
              'rounded-card px-2 py-2 text-sm',
              n.readAt === null ? 'bg-sunken text-text' : 'text-text-muted',
            )}
          >
            <p className="line-clamp-2">{textFor(n)}</p>
            <p className="mt-0.5 flex items-center gap-2 text-xs text-text-faint">
              <time dateTime={n.createdAt}>{formatRelativeTime(n.createdAt, locale)}</time>
              {typeof n.payload['remaining'] === 'number' && (
                <Amount value={n.payload['remaining']} tone="giving" className="text-xs" />
              )}
            </p>
          </li>
        ))}
      </ul>
    </Popover>
  );
}
