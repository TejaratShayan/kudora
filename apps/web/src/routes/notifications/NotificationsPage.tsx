import { useEffect } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';

import { cn } from '@/lib/cn';
import { useLocale } from '@/stores/ui';
import { formatRelativeTime } from '@/lib/format';
import { PageHeader } from '@/components/primitives/PageHeader';
import { EmptyState } from '@/components/primitives/EmptyState';
import { FeedSkeleton } from '@/components/primitives/Skeleton';
import { api } from '@/data/client';
import { qk, useNotifications } from '@/data/queries';
import type { NotificationDto } from '@/data/types';

/**
 * Notifications — the read side of a write path the redesign orphaned.
 *
 * The old header had a bell; the redesign deleted the header and the bell went
 * with it, leaving a data layer and an API with no surface at all. This page is
 * deliberately simpler than the bell was: a list, unread first, marked read by
 * the act of looking. A notification feed is a doorbell, not an inbox — nothing
 * here needs managing.
 */
export default function NotificationsPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data, isPending } = useNotifications();

  /**
   * Opening the page IS reading it. Marked after the list renders — not on
   * click-per-item — and the cache is patched locally so the unread badge in
   * the nav clears without a refetch round-trip.
   */
  useEffect(() => {
    if (!data || data.every((n) => n.readAt !== null)) return;
    const timer = setTimeout(() => {
      void api.markNotificationsRead().then(() => {
        qc.setQueryData<NotificationDto[]>(qk.notifications, (old) =>
          (old ?? []).map((n) => ({ ...n, readAt: n.readAt ?? new Date().toISOString() })),
        );
        void qc.invalidateQueries({ queryKey: qk.me });
      });
      // A beat of delay so the person actually sees which rows were the new
      // ones before the highlight fades.
    }, 1500);
    return () => clearTimeout(timer);
  }, [data, qc]);

  return (
    <div className="page-shell screen-enter max-w-[680px]">
      <PageHeader title={t('notifications.title')} subtitle={t('notifications.subtitle')} />

      <div className="mt-6">
        {isPending ? (
          <FeedSkeleton count={3} />
        ) : (data ?? []).length === 0 ? (
          <EmptyState icon="notifications" title={t('notifications.emptyTitle')} body={t('notifications.emptyBody')} />
        ) : (
          <ul className="card divide-y divide-line-soft">
            {(data ?? []).map((item) => (
              <Row key={item.id} item={item} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function Row({ item }: { item: NotificationDto }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const unread = item.readAt === null;

  /**
   * The payload's shape varies by type and none of it is trusted blindly:
   * every field is narrowed at this render site, and a payload that does not
   * match renders the generic sentence rather than "undefined thanked you".
   */
  const text = describe(item, t);
  const link = linkFor(item);

  const body = (
    <>
      <span
        aria-hidden="true"
        className={cn(
          'mt-1.5 size-2 shrink-0 rounded-full',
          unread ? 'bg-accent' : 'bg-transparent',
        )}
      />
      <span className="min-w-0 flex-1">
        <span className={cn('block text-md', unread ? 'font-semibold text-ink' : 'text-muted')}>
          {text}
        </span>
        <time dateTime={item.createdAt} className="mt-0.5 block text-xs text-muted-3">
          {formatRelativeTime(item.createdAt, locale)}
        </time>
      </span>
    </>
  );

  return (
    <li>
      {link ? (
        <Link to={link} className="flex items-start gap-3 px-5 py-3.5 hover:bg-surface-alt/50">
          {body}
        </Link>
      ) : (
        <div className="flex items-start gap-3 px-5 py-3.5">{body}</div>
      )}
    </li>
  );
}

type Translate = ReturnType<typeof useTranslation>['t'];

function describe(item: NotificationDto, t: Translate): string {
  const name =
    typeof item.payload.senderName === 'string'
      ? item.payload.senderName
      : typeof item.payload.displayName === 'string'
        ? item.payload.displayName
        : null;

  switch (item.type) {
    case 'RECOGNITION_RECEIVED':
      return name
        ? t('notifications.kind.received', { name })
        : t('notifications.kind.receivedAnon');
    case 'RECOGNITION_REACTED':
      return t('notifications.kind.reacted');
    case 'BADGE_AWARDED':
      return t('notifications.kind.badge');
    case 'REDEMPTION_STATUS':
      return t('notifications.kind.redemption');
    case 'ALLOWANCE_GRANTED':
      return t('notifications.kind.allowance');
    case 'ALLOWANCE_EXPIRING':
      return t('notifications.kind.expiring');
    case 'ANNIVERSARY':
      return t('notifications.kind.anniversary');
    default:
      return t('notifications.kind.generic');
  }
}

function linkFor(item: NotificationDto): string | null {
  switch (item.type) {
    case 'RECOGNITION_RECEIVED':
    case 'RECOGNITION_REACTED':
      return '/app';
    case 'REDEMPTION_STATUS':
      return '/app/rewards';
    case 'BADGE_AWARDED':
      return '/app/me';
    case 'ALLOWANCE_GRANTED':
    case 'ALLOWANCE_EXPIRING':
      return '/app/give';
    default:
      return null;
  }
}
