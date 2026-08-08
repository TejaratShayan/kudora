import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { Card } from '@/components/primitives/Card';
import { Button } from '@/components/primitives/Button';
import { Skeleton } from '@/components/primitives/Skeleton';
import { EmptyState } from '@/components/primitives/EmptyState';
import { toast } from '@/components/primitives/Toast';
import { LoadFailed } from '@/app/ErrorBoundary';
import {
  useBulkDecideRedemptions,
  useDecideRedemption,
  useRedemptionQueue,
} from '@/data/queries';
import { useLocale } from '@/stores/ui';
import { formatKudos } from '@/lib/format';
import type { QueuedRedemptionDto } from '@/data/types';

/**
 * The reward request queue (feature 6).
 *
 * WHAT THIS SCREEN HAS TO MAKE OBVIOUS, because getting it wrong costs somebody
 * real money:
 *
 *  - The coins are ALREADY HELD. Approving moves nothing; rejecting is what gives
 *    them back. An admin who thinks approval is what charges people will sit on the
 *    queue to be careful, and the careful thing is the opposite.
 *  - A rejection needs a reason, and the person will read it. The field is required
 *    by the server; here it is required by the button being disabled without one,
 *    so nobody types a reason into a box that then throws it away.
 *
 * Requests are oldest first: a queue people wait in is served in the order they
 * joined it.
 */
export function QueuePanel({ canDecide }: { canDecide: boolean }) {
  const { t } = useTranslation();
  const queue = useRedemptionQueue('REQUESTED');
  const bulk = useBulkDecideRedemptions();
  const [selected, setSelected] = useState<Set<string>>(new Set());

  if (queue.isPending) return <Skeleton className="h-64 w-full rounded-card" />;
  if (queue.isError || !queue.data) return <LoadFailed onRetry={() => void queue.refetch()} />;

  const rows = queue.data;

  if (rows.length === 0) {
    return (
      <Card as="section" className="p-5">
        <EmptyState title={t('admin.queueEmpty')} body={t('admin.queueEmptyBody')} />
      </Card>
    );
  }

  const toggle = (id: string): void =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const approveSelected = (): void => {
    bulk.mutate(
      { ids: [...selected], decision: 'APPROVE', note: null },
      {
        onSuccess: (result) => {
          setSelected(new Set());
          // Reporting the count rather than "done": in a shared queue, a colleague
          // having already decided one of these is normal, not an error.
          toast(
            result.applied === result.results.length
              ? t('admin.queueBulkDone', { count: result.applied })
              : t('admin.queueBulkPartial', {
                  applied: result.applied,
                  total: result.results.length,
                }),
          );
        },
        onError: (error: unknown) =>
          toast(error instanceof Error ? error.message : t('admin.saveFailed')),
      },
    );
  };

  return (
    <Card as="section" className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-text-muted max-w-lg text-sm">{t('admin.queueIntro')}</p>

        {selected.size > 0 && canDecide && (
          <Button size="sm" variant="primary" busy={bulk.isPending} onClick={approveSelected}>
            {t('admin.queueApproveSelected', { count: selected.size })}
          </Button>
        )}
      </div>

      <ul className="divide-border mt-4 divide-y">
        {rows.map((row) => (
          <QueueRow
            key={row.id}
            row={row}
            canDecide={canDecide}
            selected={selected.has(row.id)}
            onToggle={() => toggle(row.id)}
          />
        ))}
      </ul>
    </Card>
  );
}

function QueueRow({
  row,
  canDecide,
  selected,
  onToggle,
}: {
  row: QueuedRedemptionDto;
  canDecide: boolean;
  selected: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const locale = useLocale();
  const decide = useDecideRedemption();
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');

  const onError = (error: unknown) =>
    toast(error instanceof Error ? error.message : t('admin.saveFailed'));

  return (
    <li className="py-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          {canDecide && (
            <input
              type="checkbox"
              className="accent-marigold mt-1 h-4 w-4 shrink-0"
              checked={selected}
              onChange={onToggle}
              aria-label={t('admin.queueSelect', { name: row.user.displayName })}
            />
          )}

          <div className="min-w-0">
            <p className="text-text truncate text-sm font-medium">
              {row.user.displayName} · {row.reward.title[locale] || row.reward.title.en}
            </p>
            <p className="text-text-muted text-xs">
              <bdi>{formatKudos(row.cost, locale)}</bdi>
              {' · '}
              {t('admin.queueHeld')}
            </p>
            {row.notes !== null && row.notes.length > 0 && (
              <p className="text-text-faint mt-1 text-xs">“{row.notes}”</p>
            )}
          </div>
        </div>

        {canDecide && (
          <div className="flex shrink-0 items-center gap-2">
            <Button
              size="sm"
              variant="primary"
              busy={decide.isPending}
              onClick={() =>
                decide.mutate({ id: row.id, decision: 'approve', note: null }, { onError })
              }
            >
              {t('admin.queueApprove')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setRejecting((v) => !v)}>
              {t('admin.queueReject')}
            </Button>
          </div>
        )}
      </div>

      {rejecting && (
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            className="bg-surface border-border text-text focus:border-border-strong flex-1 rounded-chip border px-3 py-1.5 text-sm focus:outline-none"
            placeholder={t('admin.queueRejectPlaceholder')}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <Button
            size="sm"
            variant="secondary"
            // Disabled rather than letting the server refuse: nobody should type a
            // reason into a box that throws it away.
            disabled={note.trim().length < 5}
            busy={decide.isPending}
            onClick={() =>
              decide.mutate(
                { id: row.id, decision: 'reject', note: note.trim() },
                {
                  onSuccess: () => {
                    setRejecting(false);
                    setNote('');
                    toast(t('admin.queueRejected'));
                  },
                  onError,
                },
              )
            }
          >
            {t('admin.queueRejectConfirm')}
          </Button>
        </div>
      )}

      <p className={cn('mt-2 text-xs', rejecting ? 'text-text-muted' : 'sr-only')}>
        {t('admin.queueRejectHelp')}
      </p>
    </li>
  );
}
