import { useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';

import { Bidi } from '@/components/primitives/Bidi';
import { cn } from '@/lib/cn';
import { Card } from '@/components/primitives/Card';
import { Avatar } from '@/components/Avatar';
import { Amount } from '@/components/primitives/Amount';
import { TagChip } from '@/components/primitives/TagChip';
import { FeedSkeleton } from '@/components/primitives/Skeleton';
import { EmptyState } from '@/components/primitives/EmptyState';
import { LoadFailed } from '@/app/ErrorBoundary';
import { useFeed } from '@/data/queries';
import { useLocale } from '@/stores/ui';
import { formatDateTime, formatRelativeTime } from '@/lib/format';

type View = 'table' | 'timeline' | 'graph';

/**
 * Recognition explorer.
 *
 * Table and timeline are implemented here. The GRAPH is deliberately not — it
 * is the payoff of this screen (slate canvas, marigold edges, node size = earned,
 * hover dims everything else to 15%) and it needs a force layout and the real
 * dataset to be anything other than a decoration. Shipping a fake graph would
 * be worse than shipping an honest "not yet": see the empty state, which says
 * what it will be rather than pretending it broke.
 *
 * Note what is NOT mirrored in RTL: the timeline's time axis. §6 lists clocks
 * and time-axis charts as explicitly exempt — time runs the same way in both
 * locales, and flipping it would be mirroring for its own sake.
 */
export default function ExplorerPage() {
  const { t } = useTranslation();
  const locale = useLocale();
  const [view, setView] = useState<View>('table');
  const feed = useFeed({ scope: 'company', limit: 50 });

  const items = feed.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <div className="page-shell max-w-5xl">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-ink">{t('explorer.title')}</h1>

        <div role="tablist" className="inline-flex rounded-pill border border-line p-0.5">
          {(['table', 'timeline', 'graph'] as const).map((value) => (
            <button
              key={value}
              role="tab"
              aria-selected={view === value}
              onClick={() => setView(value)}
              className={cn(
                'rounded-pill px-3 py-1.5 text-sm transition-colors',
                view === value ? 'bg-surface-alt font-medium text-ink' : 'text-muted hover:text-ink',
              )}
            >
              {t(`explorer.${value}`)}
            </button>
          ))}
        </div>
      </header>

      {feed.isPending && <FeedSkeleton count={3} />}
      {feed.isError && <LoadFailed onRetry={() => void feed.refetch()} />}

      {feed.isSuccess && view === 'table' && (
        <Card className="overflow-x-auto p-0">
          <table className="w-full min-w-[560px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-line text-xs text-muted-3">
                <th className="px-4 py-3 text-start font-medium">{t('explorer.colTo')}</th>
                <th className="px-4 py-3 text-start font-medium">{t('explorer.colMessage')}</th>
                <th className="px-4 py-3 text-start font-medium">{t('explorer.colTags')}</th>
                <th className="px-4 py-3 text-end font-medium">{t('explorer.colAmount')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-b border-line last:border-b-0">
                  <td className="px-4 py-3">
                    <Link to={`/people/${item.receiver.id}`} className="flex items-center gap-2">
                      <Avatar user={item.receiver} size={26} decorative />
                      <span className="truncate"><Bidi>{item.receiver.displayName}</Bidi></span>
                    </Link>
                  </td>
                  <td className="max-w-sm px-4 py-3">
                    <span className="line-clamp-2 text-muted">{item.message}</span>
                  </td>
                  <td className="px-4 py-3">
                    <span className="flex flex-wrap gap-1">
                      {item.tags.map((tag) => (
                        <TagChip key={tag.id} tag={tag} />
                      ))}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-end">
                    <Amount value={item.amount + item.bonusAmount} tone="quiet" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {feed.isSuccess && view === 'timeline' && (
        <ol className="relative flex flex-col gap-4 ps-6">
          {/* The rail is on the leading edge, so it follows reading order; the
              ORDER of events does not flip, because time does not. */}
          <span className="absolute inset-y-0 start-2 w-px bg-border" aria-hidden="true" />
          {items.map((item) => (
            <li key={item.id} className="relative">
              <span
                aria-hidden="true"
                className="absolute -start-[18px] top-2 h-2 w-2 rounded-full bg-warn"
              />
              <Card className="p-4">
                <p className="flex flex-wrap items-center gap-2 text-sm">
                  <Avatar user={item.sender} size={22} decorative />
                  <span className="font-medium"><Bidi>{item.sender.displayName}</Bidi></span>
                  <span aria-hidden="true" className="text-muted-3">
                    →
                  </span>
                  <Avatar user={item.receiver} size={22} decorative />
                  <span className="font-medium"><Bidi>{item.receiver.displayName}</Bidi></span>
                  <time
                    dateTime={item.createdAt}
                    title={formatDateTime(item.createdAt, locale)}
                    className="ms-auto text-xs text-muted-3"
                  >
                    {formatRelativeTime(item.createdAt, locale)}
                  </time>
                </p>
                <p className="mt-2 text-sm text-muted">{item.message}</p>
              </Card>
            </li>
          ))}
        </ol>
      )}

      {view === 'graph' && (
        <EmptyState
          icon="alert"
          tone="alert"
          title={t('explorer.graph')}
          body={t('errors.loadFailedBody')}
          actionLabel={t('explorer.table')}
          onAction={() => setView('table')}
        />
      )}
    </div>
  );
}
