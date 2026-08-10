import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { useLocale } from '@/stores/ui';
import { formatKudos, numericFontClass } from '@/lib/format';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/primitives/Button';
import { PageHeader } from '@/components/primitives/PageHeader';
import { EmptyState } from '@/components/primitives/EmptyState';
import { FeedSkeleton } from '@/components/primitives/Skeleton';
import { toast } from '@/components/primitives/Toast';
import { useDecideRedemption, useRedemptionQueue } from '@/data/queries';
import type { QueuedRedemptionDto } from '@/data/types';

/**
 * The reward queue — HR's landing screen and the admin's second one.
 *
 * The subtitle carries the fact that changes how these decisions feel: the kudos
 * are ALREADY set aside. Approving does not take anything from anyone, and
 * declining gives it straight back. A reviewer who believes they are spending
 * someone's balance at the moment they click approves differently from one who
 * knows the balance moved when the request was made.
 */
export default function QueuePage() {
  const { t } = useTranslation();
  const { data, isPending } = useRedemptionQueue();

  const rows = data ?? [];
  const pending = rows.filter((row) => row.status === 'REQUESTED');
  const settled = rows.filter((row) => row.status !== 'REQUESTED');

  return (
    <div className="page-shell screen-enter max-w-[1000px]">
      <PageHeader title={t('queue.title')} subtitle={t('queue.subtitle')} />

      <div className="mt-6">
        {isPending ? (
          <FeedSkeleton count={3} />
        ) : rows.length === 0 ? (
          <EmptyState title={t('queue.emptyTitle')} body={t('queue.emptyBody')} />
        ) : (
          <div className="card overflow-hidden rounded-panel">
            <div className="flex gap-4 border-b border-line-2 bg-surface-head px-5 py-2.5">
              <span className="label-caps flex-[1.4]">{t('queue.who')}</span>
              <span className="label-caps flex-[1.6]">{t('queue.item')}</span>
              <span className="label-caps w-20 text-end">{t('queue.cost')}</span>
              <span className="label-caps w-48 text-end">{t('queue.status')}</span>
            </div>

            <ul className="divide-y divide-line-soft">
              {[...pending, ...settled].map((row) => (
                <QueueRow key={row.id} row={row} />
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

function QueueRow({ row }: { row: QueuedRedemptionDto }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const decide = useDecideRedemption();

  async function act(decision: 'approve' | 'reject'): Promise<void> {
    await decide.mutateAsync({ id: row.id, decision, note: null });
    toast(decision === 'approve' ? t('queue.approved') : t('queue.declined'), {
      tone: decision === 'approve' ? 'accent' : 'neutral',
    });
  }

  return (
    <li className="flex flex-wrap items-center gap-4 px-5 py-3">
      <div className="flex min-w-0 flex-[1.4] items-center gap-2.5">
        <Avatar
          user={{
            id: row.user.id,
            displayName: row.user.displayName,
            samAccountName: row.user.samAccountName,
            avatarUrl: null,
          }}
          size={26}
          decorative
        />
        <span className="truncate text-base font-medium text-ink">{row.user.displayName}</span>
      </div>

      <span className="min-w-0 flex-[1.6] truncate text-base text-ink">
        {row.reward.title[locale] || row.reward.title.en}
      </span>

      <span className={cn('w-20 shrink-0 text-end text-base text-muted', numericFontClass(locale))}>
        <bdi>{formatKudos(row.cost, locale)}</bdi>
      </span>

      <div className="flex w-48 shrink-0 justify-end gap-2">
        {row.status === 'REQUESTED' ? (
          <>
            <Button size="sm" variant="danger" busy={decide.isPending} onClick={() => void act('reject')}>
              {t('queue.decline')}
            </Button>
            <Button
              size="sm"
              variant="primary"
              busy={decide.isPending}
              onClick={() => void act('approve')}
            >
              {t('queue.approve')}
            </Button>
          </>
        ) : (
          <span
            className={cn(
              'rounded-pill px-2.5 py-1 text-xs font-semibold',
              row.status === 'REJECTED'
                ? 'bg-danger-soft text-danger'
                : 'bg-accent-soft text-accent-strong',
            )}
          >
            {t(`rewards.status.${row.status}`)}
          </span>
        )}
      </div>
    </li>
  );
}
