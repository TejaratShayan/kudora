import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { Card } from '@/components/primitives/Card';
import { Button } from '@/components/primitives/Button';
import { Skeleton } from '@/components/primitives/Skeleton';
import { toast } from '@/components/primitives/Toast';
import { LoadFailed } from '@/app/ErrorBoundary';
import {
  useAdjustRewardStock,
  useAdminRewards,
  useRetireAdminReward,
  useUpdateAdminReward,
} from '@/data/queries';
import { useLocale } from '@/stores/ui';
import { formatKudos, formatNumber } from '@/lib/format';
import type { AdminRewardDto } from '@/data/types';

/**
 * The catalogue (feature 5).
 *
 * Three product rules are visible on this screen rather than buried in the API,
 * because an admin will otherwise assume the opposite of each:
 *
 *  - A PRICE CHANGE IS NOT RETROACTIVE. `Redemption.cost` is snapshotted, so
 *    anything already in the queue keeps the price it was requested at.
 *  - STOCK MOVES BY A DELTA. Two people correcting the same number from the same
 *    screen both land; "set stock to 35" silently discards one of them.
 *  - NOTHING IS DELETED. `Redemption.rewardId` is required, so removing a reward
 *    would erase the record of what somebody spent their Kudos on. Retiring takes it
 *    out of the store and leaves everything else intact.
 */
export function RewardsPanel({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation();
  const query = useAdminRewards();
  const [showRetired, setShowRetired] = useState(false);

  if (query.isPending) return <Skeleton className="h-64 w-full rounded-card" />;
  if (query.isError || !query.data) return <LoadFailed onRetry={() => void query.refetch()} />;

  const retiredCount = query.data.filter((r) => !r.isActive).length;
  const rewards = query.data.filter((r) => showRetired || r.isActive);

  return (
    <Card as="section" className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-text-muted max-w-lg text-sm">{t('admin.rewardsIntro')}</p>

        {retiredCount > 0 && (
          <Button size="sm" variant="ghost" onClick={() => setShowRetired((v) => !v)}>
            {showRetired
              ? t('admin.rewardHideRetired')
              : t('admin.rewardShowRetired', { count: retiredCount })}
          </Button>
        )}
      </div>

      <ul className="divide-border mt-4 divide-y">
        {rewards.map((reward) => (
          <RewardRow key={reward.id} reward={reward} canEdit={canEdit} />
        ))}
      </ul>

      <p className="text-text-muted mt-4 text-xs">{t('admin.rewardRetireHelp')}</p>
    </Card>
  );
}

function RewardRow({ reward, canEdit }: { reward: AdminRewardDto; canEdit: boolean }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const update = useUpdateAdminReward();
  const adjust = useAdjustRewardStock();
  const retire = useRetireAdminReward();

  const onError = (error: unknown) =>
    toast(error instanceof Error ? error.message : t('admin.saveFailed'));

  const inputClass =
    'bg-surface border-border text-text focus:border-border-strong w-24 rounded-chip border px-2 py-1 text-end text-sm tabular-nums focus:outline-none disabled:opacity-60';

  const changeStock = (delta: number): void => {
    adjust.mutate(
      { id: reward.id, input: { delta, reason: t('admin.stockManualReason') } },
      { onError },
    );
  };

  return (
    <li className="flex flex-col gap-3 py-3 lg:flex-row lg:items-center lg:justify-between">
      <div className="min-w-0">
        <p className={cn('truncate text-sm font-medium', reward.isActive ? 'text-text' : 'text-text-muted')}>
          {reward.title[locale] || reward.title.en}
        </p>
        <p className="text-text-muted text-xs">
          {reward.vendor
            ? reward.vendor.name[locale] || reward.vendor.name.en
            : t('admin.rewardNoVendor')}
          {' · '}
          {t('admin.rewardRedemptions', { count: reward._count.redemptions })}
          {!reward.isActive && ` · ${t('admin.rewardRetired')}`}
        </p>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-4">
        <label className="text-text-muted flex items-center gap-2 text-xs">
          {t('admin.rewardCost')}
          <input
            type="number"
            className={inputClass}
            min={1}
            defaultValue={reward.cost}
            disabled={!canEdit}
            onBlur={(e) => {
              const next = Number(e.target.value);
              if (!Number.isInteger(next) || next < 1 || next === reward.cost) return;
              update.mutate({ id: reward.id, input: { cost: next } }, { onError });
            }}
          />
          <span className="tabular-nums">
            <bdi>{formatKudos(reward.cost, locale)}</bdi>
          </span>
        </label>

        {/* Stock is buttons, not a field. The endpoint takes a delta and the UI
            should not pretend otherwise by offering a box to type a total into. */}
        <div className="text-text-muted flex items-center gap-2 text-xs">
          {t('admin.rewardStock')}
          {reward.stock === null ? (
            <span className="text-text-faint">{t('admin.rewardUnlimited')}</span>
          ) : (
            <span className="flex items-center gap-1">
              <Button
                size="sm"
                variant="ghost"
                disabled={!canEdit || reward.stock === 0}
                busy={adjust.isPending}
                onClick={() => changeStock(-1)}
                aria-label={t('admin.stockDecrease')}
              >
                −
              </Button>
              <span className="text-text w-10 text-center tabular-nums">
                {formatNumber(reward.stock, locale)}
              </span>
              <Button
                size="sm"
                variant="ghost"
                disabled={!canEdit}
                busy={adjust.isPending}
                onClick={() => changeStock(1)}
                aria-label={t('admin.stockIncrease')}
              >
                +
              </Button>
            </span>
          )}
        </div>

        {canEdit && reward.isActive && (
          <Button
            size="sm"
            variant="ghost"
            busy={retire.isPending}
            onClick={() => retire.mutate(reward.id, { onError })}
          >
            {t('admin.rewardRetire')}
          </Button>
        )}

        {canEdit && !reward.isActive && (
          <Button
            size="sm"
            variant="secondary"
            busy={update.isPending}
            onClick={() => update.mutate({ id: reward.id, input: { isActive: true } }, { onError })}
          >
            {t('admin.vendorReactivate')}
          </Button>
        )}
      </div>
    </li>
  );
}
