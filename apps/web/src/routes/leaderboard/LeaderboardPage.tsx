import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { Card } from '@/components/primitives/Card';
import { Amount } from '@/components/primitives/Amount';
import { Avatar } from '@/components/Avatar';
import { Skeleton } from '@/components/primitives/Skeleton';
import { LoadFailed } from '@/app/ErrorBoundary';
import { useLeaderboard, useMe, useTags } from '@/data/queries';
import { useLocale } from '@/stores/ui';
import { formatNumber } from '@/lib/format';

/**
 * Leaderboard.
 *
 * Two details from DESIGN.md §4 that carry the design's intent:
 *
 *  - the podium uses the display face with `WONK` on — the one place in the app
 *    allowed to look a little handmade, because a podium that looks like a
 *    quarterly report misses the point of a thank-you tool;
 *  - the signed-in user's row is PINNED to the bottom edge when they are out of
 *    range, so the table always answers "where am I" without scrolling.
 *
 * Movement arrows (▲/▼) are direction-aware in the sense that matters: they
 * point up and down, which is unaffected by writing direction, while the row
 * layout itself flips with `dir` because every offset here is logical.
 */
export default function LeaderboardPage() {
  const { t } = useTranslation();
  const locale = useLocale();
  const { data: me } = useMe();
  const { data: tags } = useTags();
  const board = useLeaderboard();

  if (board.isPending) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-8">
        <Skeleton className="h-44 w-full rounded-card" />
        <div className="mt-6 flex flex-col gap-2">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-14 w-full rounded-card" />
          ))}
        </div>
      </div>
    );
  }

  if (board.isError || !board.data) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-8">
        <LoadFailed onRetry={() => void board.refetch()} />
      </div>
    );
  }

  const rows = board.data;
  const podium = rows.slice(0, 3);
  const rest = rows.slice(3);
  const myRow = rows.find((r) => r.user.id === me?.user.id);
  const myRowVisible = rest.some((r) => r.user.id === me?.user.id);

  // 2 → 1 → 3, which is how a podium is read, not how an array is ordered.
  const podiumOrder = [podium[1], podium[0], podium[2]].filter(Boolean);

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <header className="mb-6 flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-xl font-semibold text-text">{t('leaderboard.title')}</h1>
        <p className="text-sm text-text-muted">
          {t('leaderboard.mostAppreciated')} · {t('leaderboard.thisSeason')} ·{' '}
          {t('leaderboard.scopeCompany')}
        </p>
      </header>

      <div className="flex items-end justify-center gap-3 sm:gap-6">
        {podiumOrder.map((row, i) => {
          if (!row) return null;
          const height = row.rank === 1 ? 132 : row.rank === 2 ? 104 : 88;
          return (
            <div key={row.user.id} className="flex flex-col items-center gap-2">
              <Avatar user={row.user} size={row.rank === 1 ? 56 : 40} ring="giving" />
              <span
                className={cn(
                  'max-w-28 truncate text-sm',
                  row.rank === 1 && 'display-face display-wonk text-2xl',
                )}
              >
                {row.user.displayName}
              </span>
              <Amount value={row.earned} tone="earned" animate className="text-sm" />
              <div
                className="flex w-20 items-start justify-center rounded-t-card border border-b-0 border-border bg-sunken pt-2 sm:w-28"
                style={{ height, animationDelay: `${i * 40}ms` }}
              >
                <span className="text-lg font-semibold text-text-faint tabular">
                  {formatNumber(row.rank, locale)}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      <Card className="mt-6 overflow-hidden p-0">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-border text-start text-xs text-text-faint">
              <th className="px-4 py-3 text-start font-medium">{t('leaderboard.rank')}</th>
              <th className="px-4 py-3 text-start font-medium">{t('leaderboard.person')}</th>
              <th className="hidden px-4 py-3 text-start font-medium sm:table-cell">
                {t('leaderboard.tagMix')}
              </th>
              <th className="px-4 py-3 text-end font-medium">{t('leaderboard.earned')}</th>
              <th className="px-4 py-3 text-end font-medium">{t('leaderboard.change')}</th>
            </tr>
          </thead>
          <tbody>
            {rest.map((row) => (
              <LeaderboardRowView
                key={row.user.id}
                row={row}
                tags={tags ?? []}
                isMe={row.user.id === me?.user.id}
              />
            ))}
          </tbody>
        </table>

        {myRow && !myRowVisible && (
          <div className="border-t-2 border-marigold">
            <table className="w-full border-collapse text-sm">
              <tbody>
                <LeaderboardRowView row={myRow} tags={tags ?? []} isMe pinned />
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

interface RowProps {
  row: import('@/data/types').LeaderboardRow;
  tags: import('@/data/types').TagDto[];
  isMe: boolean;
  pinned?: boolean;
}

function LeaderboardRowView({ row, tags, isMe, pinned = false }: RowProps) {
  const { t } = useTranslation();
  const locale = useLocale();

  return (
    <tr
      className={cn('border-b border-border last:border-b-0', isMe && 'bg-sunken')}
      aria-label={pinned ? t('leaderboard.yourRow') : undefined}
    >
      <td className="px-4 py-3 text-text-faint tabular">{formatNumber(row.rank, locale)}</td>

      <td className="px-4 py-3">
        <Link to={`/people/${row.user.id}`} className="flex items-center gap-2">
          <Avatar user={row.user} size={24} decorative />
          <span className="truncate">{row.user.displayName}</span>
        </Link>
      </td>

      <td className="hidden px-4 py-3 sm:table-cell">
        <span className="flex h-2 w-28 overflow-hidden rounded-chip bg-sunken" aria-hidden="true">
          {Object.entries(row.tagMix).map(([slug, share]) => {
            const tag = tags.find((x) => x.slug === slug);
            const accent =
              tag?.color === 'jade' ? 'bg-jade' : tag?.color === 'blush' ? 'bg-blush' : 'bg-marigold';
            return (
              <span key={slug} className={accent} style={{ inlineSize: `${share * 100}%` }} />
            );
          })}
        </span>
      </td>

      <td className="px-4 py-3 text-end">
        <Amount value={row.earned} tone="earned" />
      </td>

      <td className="px-4 py-3 text-end">
        {row.delta === 0 ? (
          <span className="text-text-faint">·</span>
        ) : (
          <span className={cn('tabular', row.delta > 0 ? 'text-earned' : 'text-people')}>
            {row.delta > 0 ? '▲' : '▼'} {formatNumber(Math.abs(row.delta), locale)}
          </span>
        )}
      </td>
    </tr>
  );
}
