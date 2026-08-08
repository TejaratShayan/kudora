import { useTranslation } from 'react-i18next';

import { Card } from '@/components/primitives/Card';
import { Button } from '@/components/primitives/Button';
import { Skeleton } from '@/components/primitives/Skeleton';
import { toast } from '@/components/primitives/Toast';
import { LoadFailed } from '@/app/ErrorBoundary';
import { useAdminTags, useRetireAdminTag, useUpdateAdminTag } from '@/data/queries';
import { useLocale } from '@/stores/ui';
import { formatNumber } from '@/lib/format';
import type { AdminTagDto } from '@/data/types';

/**
 * Labels, their weight, and their suggested amount.
 *
 * Two product rules are visible on this screen rather than hidden in the API, because
 * they are the two an admin will otherwise assume the opposite of:
 *
 *  - THE WEIGHT IS NOT RETROACTIVE. Each recognition stores the multiplier it was
 *    sent with, so changing a label here never re-prices anything already given.
 *  - THE SUGGESTION IS NOT A RULE. It pre-fills the composer and is never read when
 *    a send is processed. A label that could set the amount would bypass the
 *    allowance and make the per-pair cap unenforceable.
 *
 * And nothing here deletes. `RecognitionTag` is a required relation, so a used label
 * cannot be removed without destroying history; retiring hides it from the composer
 * and leaves every recognition that carries it intact.
 */
export function LabelsPanel({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation();
  const query = useAdminTags();

  if (query.isPending) return <Skeleton className="h-64 w-full rounded-card" />;
  if (query.isError || !query.data) return <LoadFailed onRetry={() => void query.refetch()} />;

  return (
    <Card as="section" className="p-5">
      <p className="text-text-muted text-sm">{t('admin.labelsIntro')}</p>

      <ul className="divide-border mt-4 divide-y">
        {query.data.map((tag) => (
          <LabelRow key={tag.id} tag={tag} canEdit={canEdit} />
        ))}
      </ul>

      <p className="text-text-muted mt-4 text-xs">{t('admin.labelRetireHelp')}</p>
    </Card>
  );
}

function LabelRow({ tag, canEdit }: { tag: AdminTagDto; canEdit: boolean }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const update = useUpdateAdminTag();
  const retire = useRetireAdminTag();

  const onError = (error: unknown) =>
    toast(error instanceof Error ? error.message : t('admin.saveFailed'));

  const inputClass =
    'bg-surface border-border text-text focus:border-border-strong w-24 rounded-chip border px-2 py-1 text-end text-sm tabular-nums focus:outline-none disabled:opacity-60';

  return (
    <li className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-center gap-3">
        {/* The label's own colour, as a mark rather than a fill — a text-on-colour
            pairing here would have to be checked for contrast per label. */}
        <span
          aria-hidden
          className="h-3 w-3 shrink-0 rounded-full"
          style={{ backgroundColor: tag.color }}
        />
        <div className="min-w-0">
          <p className="text-text truncate text-sm font-medium">{tag.label[locale]}</p>
          <p className="text-text-muted text-xs">
            {t('admin.labelUses', { count: tag._count.recognitions })}
            {!tag.isActive && ` · ${t('admin.labelRetired')}`}
          </p>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-xs text-text-muted">
          {t('admin.labelWeight')}
          <input
            type="number"
            className={inputClass}
            step={500}
            min={10000}
            max={30000}
            defaultValue={tag.multiplierBps}
            disabled={!canEdit}
            onBlur={(e) => {
              const next = Number(e.target.value);
              if (!Number.isInteger(next) || next === tag.multiplierBps) return;
              update.mutate({ id: tag.id, input: { multiplierBps: next } }, { onError });
            }}
          />
          <span className="tabular-nums">
            ×{formatNumber(tag.multiplierBps / 10000, locale)}
          </span>
        </label>

        <label className="flex items-center gap-2 text-xs text-text-muted">
          {t('admin.labelSuggested')}
          <input
            type="number"
            className={inputClass}
            min={1}
            defaultValue={tag.suggestedAmount ?? ''}
            disabled={!canEdit}
            onBlur={(e) => {
              const raw = e.target.value.trim();
              const next = raw === '' ? null : Number(raw);
              if (next !== null && !Number.isInteger(next)) return;
              if (next === tag.suggestedAmount) return;
              update.mutate({ id: tag.id, input: { suggestedAmount: next } }, { onError });
            }}
          />
        </label>

        {tag.isActive && canEdit && (
          <Button
            size="sm"
            variant="ghost"
            busy={retire.isPending}
            onClick={() => retire.mutate(tag.id, { onError })}
          >
            {t('admin.labelRetire')}
          </Button>
        )}
      </div>
    </li>
  );
}
