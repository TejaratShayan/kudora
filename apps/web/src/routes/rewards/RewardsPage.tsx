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
import { useMe, useRequestRedemption, useRewards, useVendors } from '@/data/queries';
import { useLocale } from '@/stores/ui';
import { formatKudos } from '@/lib/format';

/**
 * Rewards store.
 *
 * Two product rules are visible here rather than buried in the API:
 *
 *  - SPENDABLE IS `earnedBalance`, full stop. Coins reserved by an open café
 *    voucher are held at issue, not at burn — and the hold is a REDEEM_HOLD ledger
 *    entry that debits `earnedBalance` directly, so they have already left. This
 *    screen used to subtract `heldBalance` on top of that, charging the same
 *    voucher twice and telling people they could not afford things they could.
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
  const vendors = useVendors();
  const [affordableOnly, setAffordableOnly] = useState(false);
  /** null = every supplier. A vendor id, never a slug — slugs are not switches. */
  const [vendorId, setVendorId] = useState<string | null>(null);
  const requestRedemption = useRequestRedemption();

  const spendable = me ? me.wallet.earnedBalance : 0;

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

  const items = rewards.data.filter(
    (r) =>
      (!affordableOnly || r.cost <= spendable) && (vendorId === null || r.vendorId === vendorId),
  );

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

      {/* Suppliers, as filter chips. Rendered only when there is more than one:
          a single chip labelled "Company Café" beside an "All" chip is a control
          that cannot change anything. */}
      {(vendors.data?.length ?? 0) > 1 && (
        <div className="mb-6 flex flex-wrap gap-2" role="group" aria-label={t('rewards.vendors')}>
          <VendorChip
            label={t('rewards.allVendors')}
            selected={vendorId === null}
            onSelect={() => setVendorId(null)}
          />
          {vendors.data?.map((vendor) => (
            <VendorChip
              key={vendor.id}
              label={vendor.name[locale] || vendor.name.en}
              count={vendor.rewardCount}
              selected={vendorId === vendor.id}
              onSelect={() => setVendorId(vendor.id)}
            />
          ))}
        </div>
      )}

      {items.length === 0 ? (
        <EmptyState
          title={t('rewards.title')}
          body={t('feed.emptyFilteredBody')}
          actionLabel={t('feed.emptyFilteredAction')}
          onAction={() => {
            setAffordableOnly(false);
            setVendorId(null);
          }}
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
                    busy={requestRedemption.isPending}
                    onClick={() =>
                      requestRedemption.mutate(
                        { rewardId: reward.id },
                        {
                          onSuccess: (result) => {
                            // An instant item hands back a code to show at the
                            // counter; anything else has joined a queue a person
                            // will look at. Two different sentences, deliberately.
                            toast(
                              result.voucher
                                ? t('rewards.voucherIssued', { code: result.voucher.code })
                                : t('rewards.requested'),
                              { tone: 'earned' },
                            );
                          },
                          onError: (error: unknown) =>
                            toast(
                              error instanceof Error ? error.message : t('errors.loadFailed'),
                            ),
                        },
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

/**
 * A supplier filter chip.
 *
 * Deliberately NOT jade or marigold: those two mean earned and giving everywhere in
 * this app, and a filter is not a wallet. Selection is carried by the border and the
 * surface, which is also what keeps it legible in both themes without a second
 * colour decision.
 */
function VendorChip({
  label,
  count,
  selected,
  onSelect,
}: {
  label: string;
  count?: number;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        'rounded-chip border px-3 py-1.5 text-sm transition-colors',
        selected
          ? 'border-border-strong bg-sunken text-text font-medium'
          : 'border-border text-text-muted hover:border-border-strong hover:text-text',
      )}
    >
      {label}
      {count !== undefined && <span className="ms-1.5 text-xs text-text-faint">{count}</span>}
    </button>
  );
}
