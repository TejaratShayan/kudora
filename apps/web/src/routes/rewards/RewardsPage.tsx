import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { checkCafePurchase } from '@kudora/shared';

import { cn } from '@/lib/cn';
import { Card } from '@/components/primitives/Card';
import { Button } from '@/components/primitives/Button';
import { Amount } from '@/components/primitives/Amount';
import { Skeleton } from '@/components/primitives/Skeleton';
import { EmptyState } from '@/components/primitives/EmptyState';
import { LoadFailed } from '@/app/ErrorBoundary';
import { toast } from '@/components/primitives/Toast';
import { useMe, useRewards } from '@/data/queries';
import { useLocale } from '@/stores/ui';
import { formatKudos } from '@/lib/format';

/**
 * Rewards store.
 *
 * Two product rules are visible here rather than buried in the API:
 *
 *  - SPENDABLE is `earnedBalance - heldBalance`. Coins reserved by an open café
 *    voucher are already gone as far as this screen is concerned, because they
 *    are held at issue, not at burn — otherwise one balance could back ten
 *    vouchers.
 *  - "Affordable now" is a JADE filter, because affordability is a property of
 *    the earned wallet, and jade means earned everywhere in this app.
 *
 * Nothing on this page branches on a reward slug or name. Every behavioural
 * difference — the instant café flow, the daily limit, the approval step —
 * comes from `category` and `fulfillmentType`, which admins can change at
 * runtime.
 */
export default function RewardsPage() {
  const { t } = useTranslation();
  const locale = useLocale();
  const { data: me } = useMe();
  const rewards = useRewards();
  const [affordableOnly, setAffordableOnly] = useState(false);

  const spendable = me ? me.wallet.earnedBalance - me.wallet.heldBalance : 0;

  if (rewards.isPending) {
    return (
      <div className="mx-auto grid max-w-5xl grid-cols-1 gap-4 px-4 py-8 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-44 w-full rounded-card" />
        ))}
      </div>
    );
  }

  if (rewards.isError || !rewards.data) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-8">
        <LoadFailed onRetry={() => void rewards.refetch()} />
      </div>
    );
  }

  const items = rewards.data.filter((r) => !affordableOnly || r.cost <= spendable);

  return (
    <div className="mx-auto max-w-5xl px-4 py-8">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-text">{t('rewards.title')}</h1>

        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1.5 text-sm text-text-muted">
            <span aria-hidden="true" className="block h-4 w-1 rounded-chip bg-jade" />
            <Amount value={spendable} tone="earned" animate className="font-medium" />
          </span>

          <button
            type="button"
            role="switch"
            aria-checked={affordableOnly}
            onClick={() => setAffordableOnly((v) => !v)}
            className={cn(
              'rounded-chip border px-3 py-1.5 text-sm transition-colors',
              affordableOnly
                ? 'border-jade bg-jade text-ink'
                : 'border-border text-text-muted hover:border-border-strong',
            )}
          >
            {t('rewards.affordableNow')}
          </button>
        </div>
      </header>

      {items.length === 0 ? (
        <EmptyState
          title={t('rewards.title')}
          body={t('feed.emptyFilteredBody')}
          actionLabel={t('feed.emptyFilteredAction')}
          onAction={() => setAffordableOnly(false)}
        />
      ) : (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((reward) => {
            const check = checkCafePurchase({
              item: {
                isActive: reward.isActive,
                cost: reward.cost,
                stock: reward.stock,
                dailyLimitPerUser: reward.dailyLimitPerUser,
              },
              spendableBalance: spendable,
              redeemedToday: 0,
            });

            return (
              <Card as="li" key={reward.id} interactive className="flex flex-col p-4">
                <div className="flex items-start justify-between gap-2">
                  <h2 className="text-base font-medium text-text">
                    {reward.title[locale] || reward.title.en}
                  </h2>
                  {reward.category === 'CAFE' && (
                    <span className="rounded-chip border border-border px-2 py-0.5 text-xs text-text-faint">
                      {t('rewards.cafe')}
                    </span>
                  )}
                </div>

                <p className="mt-1 flex-1 text-sm text-text-muted">
                  {reward.description[locale] || reward.description.en}
                </p>

                {reward.dailyLimitPerUser && (
                  <p className="mt-2 text-xs text-text-faint">
                    {t('rewards.dailyLimit', { count: reward.dailyLimitPerUser })}
                  </p>
                )}

                <div className="mt-4 flex items-center justify-between gap-2">
                  <Amount value={reward.cost} tone="earned" className="text-sm font-medium" />

                  <Button
                    variant={check.ok ? 'earned' : 'secondary'}
                    size="sm"
                    disabled={!check.ok}
                    onClick={() =>
                      toast(
                        t('rewards.voucherNote', {
                          minutes: reward.voucherTtlMinutes ?? 15,
                        }),
                        { tone: 'earned' },
                      )
                    }
                  >
                    {check.ok
                      ? t('rewards.buy')
                      : check.reason === 'OUT_OF_STOCK'
                        ? t('rewards.outOfStock')
                        : check.reason === 'INSUFFICIENT_BALANCE'
                          ? formatKudos(check.shortfall, locale)
                          : t('rewards.outOfStock')}
                  </Button>
                </div>
              </Card>
            );
          })}
        </ul>
      )}
    </div>
  );
}
