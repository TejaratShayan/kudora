import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { useLocale } from '@/stores/ui';
import { formatDate, formatKudos, numericFontClass } from '@/lib/format';
import { Button, linkButtonClass } from '@/components/primitives/Button';
import { PageHeader, SectionHeading } from '@/components/primitives/PageHeader';
import { EmptyState } from '@/components/primitives/EmptyState';
import { FeedSkeleton } from '@/components/primitives/Skeleton';
import { toast } from '@/components/primitives/Toast';
import { useCancelRedemption, useMe, useMyRedemptions, useRequestRedemption, useRewards } from '@/data/queries';
import type { MyRedemptionDto, RedemptionStatus, RewardDto } from '@/data/types';

/**
 * The store, and everything you have spent earned kudos on.
 *
 * The one number that matters is at the top: what you can actually spend. It is
 * `earnedBalance` and nothing is subtracted from it — a redemption hold is
 * posted to the ledger the moment it is taken, so the coins have already left.
 * The handoff writes this as `spendable = earned − reserved`, which is true of
 * its own mock and would double-charge against this ledger.
 */
export default function RewardsPage() {
  const { t } = useTranslation();
  const locale = useLocale();
  const mono = numericFontClass(locale);

  const me = useMe();
  const rewards = useRewards();
  const mine = useMyRedemptions();

  const spendable = me.data?.wallet?.earnedBalance ?? 0;
  const spentThisYear = me.data?.wallet?.spentThisYear;
  const items = (rewards.data ?? []).filter((reward) => reward.isActive);

  return (
    <div className="page-shell screen-enter max-w-[900px]">
      <PageHeader
        title={t('rewards.title')}
        subtitle={t('rewards.subtitle')}
        action={
          <div className="text-end">
            <span className="label-caps">{t('rewards.spendable')}</span>
            <p className={cn('text-3xl font-semibold text-accent-strong', mono)}>
              <bdi>{formatKudos(spendable, locale)}</bdi>
            </p>
          </div>
        }
      />

      <div className="mt-6">
        {rewards.isPending ? (
          <FeedSkeleton count={3} />
        ) : (
          <ul className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(230px,1fr))]">
            {items.map((reward) => (
              <RewardCard
                key={reward.id}
                reward={reward}
                spendable={spendable}
                pending={(mine.data ?? []).some(
                  (row) => row.reward.id === reward.id && row.status === 'REQUESTED',
                )}
              />
            ))}
          </ul>
        )}
      </div>

      <section className="mt-11">
        <SectionHeading
          className="mb-3"
          action={
            /*
              From the server, and absent rather than guessed when it is not
              there. This was summed here from `/redemptions/mine`, which is the
              latest fifty requests with no date bound — so "spent this year"
              was all-time spending, and for a heavy user not even that.
            */
            spentThisYear === undefined ? undefined : (
              <div className="text-end">
                <span className="label-caps">{t('rewards.spentThisYear')}</span>
                <p className={cn('text-2xl font-semibold text-ink', mono)}>
                  <bdi>{formatKudos(spentThisYear, locale)}</bdi>
                </p>
              </div>
            )
          }
        >
          {t('rewards.yours')}
        </SectionHeading>
        <p className="mb-3 text-md text-muted">{t('rewards.yoursSub')}</p>

        {(mine.data ?? []).length === 0 ? (
          <EmptyState icon="rewards" title={t('rewards.noneTitle')} body={t('rewards.noneBody')} />
        ) : (
          <ul className="card divide-y divide-line-soft">
            {(mine.data ?? []).map((row) => (
              <HistoryRow key={row.id} row={row} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function RewardCard({
  reward,
  spendable,
  pending,
}: {
  reward: RewardDto;
  spendable: number;
  pending: boolean;
}) {
  const { t } = useTranslation();
  const locale = useLocale();
  const request = useRequestRedemption();

  const isCafe = reward.category === 'CAFE';
  const affordable = spendable >= reward.cost;

  async function buy(): Promise<void> {
    await request.mutateAsync({ rewardId: reward.id });
    toast(t('rewards.requested'), { tone: 'accent' });
  }

  return (
    <li className="card flex flex-col p-4">
      {/*
        A tinted block standing in for photography that has not been shot yet,
        labelled with what belongs there. A grey box would read as an image that
        failed to load; this reads as a decision nobody has made yet, which is
        what it is.
      */}
      <div
        className="grid h-24 place-items-center rounded-control"
        style={{ background: 'var(--color-placeholder)' }}
      >
        {reward.imageUrl ? (
          <img
            src={reward.imageUrl}
            alt=""
            className="h-full w-full rounded-control object-cover"
            loading="lazy"
          />
        ) : (
          <span className={cn('text-2xs text-muted-2', numericFontClass(locale))}>
            {t('rewards.photoSlot')}
          </span>
        )}
      </div>

      <p className="mt-3 text-md font-semibold text-ink">
        {reward.title[locale] || reward.title.en}
      </p>

      <div className="mt-auto flex items-center justify-between gap-2 pt-3">
        <span className={cn('text-[14px] font-semibold text-ink', numericFontClass(locale))}>
          <bdi>{formatKudos(reward.cost, locale)}</bdi>
        </span>

        {isCafe ? (
          // The café item routes to the café screen rather than buying here:
          // an instant voucher needs somewhere to show the code, and that place
          // is a screen, not a toast.
          <Link to="/app/cafe" className={linkButtonClass('primary', 'sm')}>
            {t('rewards.buy')}
          </Link>
        ) : (
          <Button
            size="sm"
            variant={pending ? 'secondary' : 'primary'}
            disabled={pending || !affordable}
            busy={request.isPending}
            onClick={() => void buy()}
          >
            {pending
              ? t('rewards.requestedShort')
              : affordable
                ? t('rewards.request')
                : t('rewards.notEnough')}
          </Button>
        )}
      </div>

      {pending && (
        <p className="mt-3 border-t border-line-soft pt-2.5 text-xs text-muted-2">
          {t('rewards.reservedNote')}
        </p>
      )}
    </li>
  );
}

/** Status pill colours. Every refund case says "refunded" — people ask. */
const STATUS_STYLE: Record<RedemptionStatus, string> = {
  FULFILLED: 'bg-accent-soft text-accent-strong',
  APPROVED: 'bg-accent-soft text-accent-strong',
  REQUESTED: 'bg-warn-soft text-warn',
  REJECTED: 'bg-danger-soft text-danger',
  CANCELLED: 'bg-surface-alt text-muted',
};

function HistoryRow({ row }: { row: MyRedemptionDto }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const cancel = useCancelRedemption();

  return (
    <li className="flex items-center gap-3 px-5 py-3">
      <div className="min-w-0 flex-1">
        <p className="truncate text-md font-semibold text-ink">
          {row.reward.title[locale] || row.reward.title.en}
        </p>
        <p className="text-sm text-muted-3">{formatDate(row.createdAt, locale)}</p>
      </div>

      <span
        className={cn(
          'shrink-0 rounded-pill px-2.5 py-1 text-xs font-semibold',
          STATUS_STYLE[row.status],
        )}
      >
        {t(`rewards.status.${row.status}`)}
      </span>

      {/*
        Cancelling is only offered while the request is still WAITING — after
        approval the coins are spent and taking it back is HR's decision, not a
        button. The refund sentence is on the button's title, because "cancel"
        next to money is a word people hover before they trust.
      */}
      {row.status === 'REQUESTED' && (
        <Button
          size="sm"
          variant="danger"
          busy={cancel.isPending}
          title={t('rewards.cancelHint')}
          onClick={() => {
            cancel.mutate(row.id);
            toast(t('rewards.cancelled'), { tone: 'neutral' });
          }}
        >
          {t('common.cancel')}
        </Button>
      )}

      <span
        className={cn('w-16 shrink-0 text-end text-md text-muted', numericFontClass(locale))}
      >
        <bdi>{formatKudos(row.cost, locale)}</bdi>
      </span>
    </li>
  );
}
