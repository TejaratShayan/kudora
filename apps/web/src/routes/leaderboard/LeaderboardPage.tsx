import { useTranslation } from 'react-i18next';

import { Bidi } from '@/components/primitives/Bidi';
import { cn } from '@/lib/cn';
import { useLocale } from '@/stores/ui';
import { formatKudos, formatNumber, numericFontClass } from '@/lib/format';
import { Avatar } from '@/components/Avatar';
import { PageHeader } from '@/components/primitives/PageHeader';
import { FeedSkeleton } from '@/components/primitives/Skeleton';
import { useLeaderboard } from '@/data/queries';
import type { LeaderboardRow } from '@/data/types';

/**
 * Two boards, side by side, with identical weight.
 *
 * Most appreciated and most generous get the same card, the same type and the
 * same position — there is no primary and no secondary. That is the one design
 * decision on this screen and it is a product decision, not a layout one: a
 * recognition platform that ranks receiving above giving teaches people to
 * collect, and the giving allowance exists precisely because it cannot be
 * collected.
 */
export default function LeaderboardPage() {
  const { t } = useTranslation();
  const { data, isPending } = useLeaderboard();

  const rows = data ?? [];
  const appreciated = [...rows].sort((a, b) => b.earned - a.earned).slice(0, 10);
  const generous = [...rows].sort((a, b) => b.given - a.given).slice(0, 10);

  return (
    <div className="page-shell screen-enter max-w-[900px]">
      <PageHeader title={t('leaderboard.title')} subtitle={t('leaderboard.season')} />

      {isPending ? (
        <div className="mt-6">
          <FeedSkeleton count={2} />
        </div>
      ) : (
        <div className="mt-6 grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(300px,1fr))]">
          <Board
            title={t('leaderboard.mostAppreciated')}
            subtitle={t('leaderboard.mostAppreciatedSub')}
            rows={appreciated}
            valueOf={(row) => row.earned}
          />
          <Board
            title={t('leaderboard.mostGenerous')}
            subtitle={t('leaderboard.mostGenerousSub')}
            rows={generous}
            valueOf={(row) => row.given}
          />
        </div>
      )}
    </div>
  );
}

function Board({
  title,
  subtitle,
  rows,
  valueOf,
}: {
  title: string;
  subtitle: string;
  rows: LeaderboardRow[];
  valueOf: (row: LeaderboardRow) => number;
}) {
  const locale = useLocale();
  const mono = numericFontClass(locale);

  return (
    <section className="card overflow-hidden rounded-panel">
      <header className="border-b border-line-soft px-5 py-4">
        <h2 className="text-lg font-[650] text-ink">{title}</h2>
        <p className="mt-0.5 text-sm text-muted-2">{subtitle}</p>
      </header>

      <ol className="divide-y divide-line-soft">
        {rows.map((row, index) => (
          <li key={row.user.id} className="flex items-center gap-3 px-5 py-2.5">
            {/*
              The rank is re-derived from THIS board's ordering rather than read
              from `row.rank`, which is the received-ranking the server sends. On
              the generous board those two disagree, and showing the server's
              number beside a differently-sorted list is how a leaderboard ends up
              with two number ones.
            */}
            <span className={cn('w-5 shrink-0 text-sm text-muted-3', mono)}>
              {formatNumber(index + 1, locale)}
            </span>
            <Avatar user={row.user} size={26} decorative />
            <span className="min-w-0 flex-1 truncate text-base font-[550] text-ink">
              <Bidi>{row.user.displayName}</Bidi>
            </span>
            <span className={cn('shrink-0 text-base font-semibold text-accent-strong', mono)}>
              <bdi>{formatKudos(valueOf(row), locale)}</bdi>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
