import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { Button } from '@/components/primitives/Button';
import { EmptyState } from '@/components/primitives/EmptyState';
import { FeedSkeleton } from '@/components/primitives/Skeleton';
import { FeedCard } from '@/components/feed/FeedCard';
import { LoadFailed } from '@/app/ErrorBoundary';
import { useFeed, useMe, useTags, useToggleReaction } from '@/data/queries';
import { useLocale, useUiStore } from '@/stores/ui';
import { formatKudos } from '@/lib/format';
import { useOnScreen } from '@/lib/hooks';
import type { FeedQuery } from '@/data/types';

import { LeftRail } from './LeftRail';
import { NudgesRail } from './NudgesRail';

type Density = 'feed' | 'mosaic';

/**
 * Wall of Gratitude (`/`) — the app's home and the only screen most employees
 * will ever open.
 *
 * Three columns at desktop width (DESIGN.md §4): a persistent left rail with the
 * ambient Coin Column and the filters, the feed centre-right, and nudges on the
 * far side. Below `lg` the rails collapse and the feed becomes the page, which
 * is the correct priority on a phone: the wallet is one tap away in the header,
 * the messages are why you came.
 *
 * "Feed" and "Mosaic" are the same data at two densities, not two components —
 * the mosaic is the feed card in a narrower column, so nothing about the
 * message's typography changes between them.
 */
export default function WallPage() {
  const { t } = useTranslation();
  const locale = useLocale();
  const openComposer = useUiStore((s) => s.openComposer);

  const [scope, setScope] = useState<FeedQuery['scope']>('company');
  const [tagSlugs, setTagSlugs] = useState<string[]>([]);
  const [density, setDensity] = useState<Density>('feed');

  const query = useMemo<FeedQuery>(() => ({ scope, tagSlugs }), [scope, tagSlugs]);

  const { data: me } = useMe();
  const { data: tags } = useTags();
  const feed = useFeed(query);
  const toggleReaction = useToggleReaction();

  // Infinite scroll. In an effect, never during render — fetching in render is
  // how you get two pages appended for one intersection under StrictMode.
  const sentinelRef = useRef<HTMLDivElement>(null);
  const sentinelVisible = useOnScreen(sentinelRef, '400px');
  useEffect(() => {
    if (sentinelVisible && feed.hasNextPage && !feed.isFetchingNextPage) {
      void feed.fetchNextPage();
    }
  }, [sentinelVisible, feed]);

  const items = feed.data?.pages.flatMap((page) => page.items) ?? [];
  const filtered = tagSlugs.length > 0 || scope !== 'company';

  return (
    <div className="mx-auto grid max-w-[1440px] grid-cols-1 gap-6 px-3 py-6 sm:px-5 lg:grid-cols-[220px_minmax(0,1fr)] xl:grid-cols-[220px_minmax(0,1fr)_260px]">
      <LeftRail
        scope={scope}
        onScopeChange={setScope}
        tags={tags ?? []}
        selectedTagSlugs={tagSlugs}
        onToggleTag={(slug) =>
          setTagSlugs((current) =>
            current.includes(slug) ? current.filter((s) => s !== slug) : [...current, slug],
          )
        }
      />

      <section aria-label={t('a11y.feedRegion')} className="min-w-0">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h1 className="text-xl font-semibold text-text">{t('feed.title')}</h1>

          <div
            role="tablist"
            aria-label={t('feed.title')}
            className="inline-flex rounded-chip border border-border p-0.5"
          >
            {(['feed', 'mosaic'] as const).map((value) => (
              <button
                key={value}
                role="tab"
                aria-selected={density === value}
                onClick={() => setDensity(value)}
                className={cn(
                  'rounded-chip px-3 py-1.5 text-sm transition-colors',
                  density === value
                    ? 'bg-sunken font-medium text-text'
                    : 'text-text-muted hover:text-text',
                )}
              >
                {t(value === 'feed' ? 'feed.tabFeed' : 'feed.tabMosaic')}
              </button>
            ))}
          </div>
        </div>

        {feed.isPending && <FeedSkeleton count={4} />}

        {feed.isError && <LoadFailed onRetry={() => void feed.refetch()} />}

        {feed.isSuccess && items.length === 0 && (
          <EmptyState
            title={t(filtered ? 'feed.emptyFilteredTitle' : 'feed.emptyTitle')}
            body={
              filtered
                ? t('feed.emptyFilteredBody')
                : t('feed.emptyBody', {
                    amount: formatKudos(me?.wallet.givingBalance ?? 0, locale),
                  })
            }
            actionLabel={t(filtered ? 'feed.emptyFilteredAction' : 'feed.emptyAction')}
            onAction={() => {
              if (filtered) {
                setTagSlugs([]);
                setScope('company');
              } else {
                openComposer();
              }
            }}
          />
        )}

        {feed.isSuccess && items.length > 0 && (
          <div
            className={cn(
              density === 'mosaic'
                ? 'columns-1 gap-4 [&>*]:mb-4 md:columns-2 xl:columns-2'
                : 'flex flex-col gap-4',
            )}
          >
            <AnimatePresence initial={false} mode="popLayout">
              {items.map((item, index) => (
                <div key={item.id} className={density === 'mosaic' ? 'break-inside-avoid' : ''}>
                  <FeedCard
                    recognition={item}
                    index={index}
                    onReact={(recognitionId, emoji) =>
                      toggleReaction.mutate({ recognitionId, emoji })
                    }
                  />
                </div>
              ))}
            </AnimatePresence>
          </div>
        )}

        <div ref={sentinelRef} className="h-8" aria-hidden="true" />

        {feed.isFetchingNextPage && <FeedSkeleton count={1} />}

        {feed.isSuccess && !feed.hasNextPage && items.length > 0 && (
          <p className="py-6 text-center text-sm text-text-faint">{t('feed.endOfFeed')}</p>
        )}

        {/* The observer handles the common case; the button is the accessible
            and no-JS-scroll path, not a decoration. */}
        {feed.hasNextPage && (
          <div className="flex justify-center py-2">
            <Button
              variant="ghost"
              size="sm"
              busy={feed.isFetchingNextPage}
              onClick={() => void feed.fetchNextPage()}
            >
              {t('feed.loadMore')}
            </Button>
          </div>
        )}
      </section>

      <NudgesRail />
    </div>
  );
}
