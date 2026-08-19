import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { useLocale } from '@/stores/ui';
import { formatKudos, numericFontClass } from '@/lib/format';
import { Button, linkButtonClass } from '@/components/primitives/Button';
import { PageHeader } from '@/components/primitives/PageHeader';
import { EmptyState } from '@/components/primitives/EmptyState';
import { FeedSkeleton } from '@/components/primitives/Skeleton';
import {
  BoardDirection,
  LedgerDirection,
  NotesDirection,
  type WallDirection,
} from '@/components/feed/directions';
import { useFeed, useMe, useModeration, useToggleReaction } from '@/data/queries';
import { EmojiRain } from '@/components/EmojiRain';
import { api } from '@/data/client';
import type { EmojiBurstDto } from '@/data/types';
import type { FeedQuery } from '@/data/types';

const FILTERS = [
  { key: 'all', scope: 'company' },
  { key: 'team', scope: 'team' },
  { key: 'me', scope: 'mentions' },
] as const satisfies readonly { key: string; scope: FeedQuery['scope'] }[];

const DIRECTIONS: WallDirection[] = ['notes', 'ledger', 'board'];

/**
 * The Wall — the shared feed of everything being appreciated across the company.
 *
 * It serves two panels. In the employee panel it is the landing screen and
 * carries the nudge banner, the give button and the cheer control; in the HR
 * panel it is read-only, because HR reads the wall to understand the company and
 * has no business cheering from a moderation seat. The difference is decided
 * once, here, from the URL — not by a prop threaded through five components.
 */
export default function WallPage() {
  const { t } = useTranslation();
  const location = useLocation();

  const readOnly = location.pathname.startsWith('/hr');

  const [filter, setFilter] = useState<(typeof FILTERS)[number]['key']>('all');
  const [direction, setDirection] = useState<WallDirection>('notes');

  const scope = FILTERS.find((f) => f.key === filter)?.scope ?? 'company';
  const feed = useFeed({ scope });
  const me = useMe();
  const cheer = useToggleReaction();

  const items = feed.data?.pages.flatMap((page) => page.items) ?? [];

  /**
   * Servatjoo mode: whatever people threw at you since you last looked, claimed
   * once and rained once.
   *
   * Claimed HERE rather than in the shell because the wall is where the design
   * says it lands, and because a burst that fires over the café counter or the
   * settings screen is a burst somebody sees while doing something else.
   */
  const moderation = useModeration();
  const [bursts, setBursts] = useState<EmojiBurstDto[]>([]);

  /**
   * Guarded by a ref, and the result is NEVER discarded. Both halves matter.
   *
   * Claiming is a DESTRUCTIVE READ: the server hands the bursts over and forgets
   * them. The usual `let cancelled = false` cleanup pattern is therefore exactly
   * wrong here — it throws away a result that no longer exists anywhere else.
   *
   * That is not theoretical. React's StrictMode double-invokes effects in
   * DEVELOPMENT builds only: the first pass claimed the queue, its cleanup set
   * `cancelled`, the result was dropped, and the second pass claimed an
   * already-empty queue. The emoji were consumed and never shown — but only
   * under `pnpm dev`. A production build has no double-invoke, so the same code
   * worked when built and failed when developed, which is why testing the
   * preview build missed it entirely.
   *
   * The ref makes the claim happen at most once per mount; dropping the
   * cancellation flag makes a late resolve still land. Setting state after
   * unmount is a no-op in React 18+, so there is nothing to guard against.
   */
  const claimed = useRef(false);

  useEffect(() => {
    if (readOnly || moderation.data?.servatjooEnabled !== true) return;
    if (claimed.current) return;
    claimed.current = true;

    void api.claimEmojiBursts().then((incoming) => {
      if (incoming.length > 0) setBursts(incoming);
    });
    // Runs once per mount of the wall, which is once per visit.
  }, [readOnly, moderation.data?.servatjooEnabled]);
  const profileBase = readOnly ? undefined : '/app/people';

  const directionProps = {
    items,
    ...(profileBase !== undefined ? { profileBase } : {}),
    ...(readOnly
      ? {}
      : {
          onCheer: (item: { id: string }) =>
            cheer.mutate({ recognitionId: item.id, emoji: '👏' }),
        }),
  };

  return (
    <div className="page-shell screen-enter max-w-4xl">
      <EmojiRain bursts={bursts} onDone={() => setBursts([])} />
      {!readOnly && me.data?.wallet && me.data.wallet.givingBalance > 0 && (
        <NudgeBanner amount={me.data.wallet.givingBalance} />
      )}

      <PageHeader
        size="lg"
        title={t('wall.title')}
        subtitle={t('wall.subtitle')}
        action={
          readOnly ? null : (
            <Link to="/app/give" className={linkButtonClass('primary', 'md')}>
              {t('wall.give')}
            </Link>
          )
        }
      />

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-b border-line-2 pb-3.5">
        <div className="flex flex-wrap gap-2">
          {FILTERS.map((option) => (
            <button
              key={option.key}
              type="button"
              aria-pressed={filter === option.key}
              onClick={() => setFilter(option.key)}
              className={cn(
                'pressable rounded-bar border px-3 py-1.5 text-sm font-semibold',
                filter === option.key
                  ? 'border-accent-strong bg-accent-strong text-on-accent'
                  : 'border-line-input bg-surface text-muted hover:border-accent',
              )}
            >
              {t(`wall.filter.${option.key}`)}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2.5">
          <span className="hidden text-xs font-semibold tracking-[0.04em] text-muted-3 sm:inline">
            {t('wall.direction')}
          </span>
          <div className="seg-track" role="group" aria-label={t('wall.direction')}>
            {DIRECTIONS.map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={direction === value}
                onClick={() => setDirection(value)}
                className="seg-item"
              >
                {t(`wall.directionName.${value}`)}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-5">
        {feed.isPending ? (
          <FeedSkeleton count={4} />
        ) : items.length === 0 ? (
          <EmptyState icon="wall" title={t('wall.emptyTitle')} body={t('wall.emptyBody')} />
        ) : direction === 'notes' ? (
          <NotesDirection {...directionProps} />
        ) : direction === 'ledger' ? (
          <LedgerDirection {...directionProps} />
        ) : (
          <BoardDirection {...directionProps} />
        )}
      </div>

      {feed.hasNextPage && (
        <div className="mt-5 flex justify-center">
          <Button onClick={() => void feed.fetchNextPage()} busy={feed.isFetchingNextPage}>
            {t('common.loadMore')}
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * The nudge, shown only while there is allowance left to give.
 *
 * It says "expires — it cannot be kept" rather than "don't forget", because the
 * fact people get wrong is not that they forgot: it is that they believe unspent
 * allowance is theirs. This is the one banner in the app, and it disappears the
 * moment the balance hits zero.
 */
function NudgeBanner({ amount }: { amount: number }) {
  const { t } = useTranslation();
  const locale = useLocale();

  return (
    <div className="mb-5 flex flex-wrap items-center gap-3.5 rounded-panel border border-warn-line bg-warn-soft px-4.5 py-3.5">
      <span className={cn('text-2xl font-semibold text-warn', numericFontClass(locale))}>
        <bdi>{formatKudos(amount, locale)}</bdi>
      </span>
      <p className="min-w-0 flex-1 text-base leading-[1.5] text-warn">{t('wall.nudge')}</p>
      <Link to="/app/give" className={linkButtonClass('warn', 'sm')}>
        {t('wall.give')}
      </Link>
    </div>
  );
}
