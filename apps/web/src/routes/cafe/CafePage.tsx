import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { useLocale } from '@/stores/ui';
import { formatKudos, numericFontClass } from '@/lib/format';
import { Button } from '@/components/primitives/Button';
import { PageHeader } from '@/components/primitives/PageHeader';
import { FeedSkeleton } from '@/components/primitives/Skeleton';
import { QrCode } from '@/components/QrCode';
import { useMe, useRequestRedemption, useRewards } from '@/data/queries';

interface ActiveCode {
  code: string;
  expiresAt: string;
  item: string;
}

/**
 * The café: buy, get a code, show it at the counter.
 *
 * There is no approval step, and the subtitle says why in the product's own
 * words — a coffee that needs sign-off is not a coffee. Coins are held at ISSUE
 * rather than at burn, because one balance backing ten open vouchers is how a
 * café becomes a way to spend money you do not have.
 *
 * The refund sentence is on screen before anybody buys. An unused code expiring
 * silently is the thing people would otherwise write a support ticket about.
 */
export default function CafePage() {
  const { t } = useTranslation();
  const locale = useLocale();
  const mono = numericFontClass(locale);

  const me = useMe();
  const rewards = useRewards();
  const request = useRequestRedemption();

  const [active, setActive] = useState<ActiveCode | null>(null);

  const spendable = me.data?.wallet?.earnedBalance ?? 0;
  const menu = (rewards.data ?? []).filter(
    (reward) => reward.category === 'CAFE' && reward.isActive,
  );

  async function buy(rewardId: string, title: string): Promise<void> {
    const result = await request.mutateAsync({ rewardId });
    if (result.voucher) {
      setActive({ code: result.voucher.code, expiresAt: result.voucher.expiresAt, item: title });
    }
  }

  if (active) {
    return (
      <div className="page-shell screen-enter max-w-[620px]">
        <div className="card mx-auto max-w-[420px] rounded-wall px-7 py-7 text-center">
          <p className="label-caps">{t('cafe.showCounter')}</p>
          <h1 className="mt-2 text-3xl font-semibold text-ink">{active.item}</h1>

          <div className="mx-auto mt-5 w-fit rounded-control border border-line bg-surface p-2">
            <QrCode code={active.code} />
          </div>

          {/*
            The typed code is the one that actually works today — the block above
            is a placeholder until a real encoder is wired in — so it is set large
            and tracked out to be read aloud across a counter.
          */}
          <p className={cn('mt-4 text-lg tracking-[0.16em] text-ink', mono)}>{active.code}</p>

          <p className={cn('mt-2 text-sm font-semibold text-warn', mono)}>
            {t('cafe.expires', { minutes: minutesUntil(active.expiresAt) })}
          </p>

          <p className="mx-auto mt-4 max-w-[46ch] text-sm text-muted-2">{t('cafe.refund')}</p>

          <Button className="mt-5" block onClick={() => setActive(null)}>
            {t('cafe.done')}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="page-shell screen-enter max-w-[620px]">
      <PageHeader
        title={t('cafe.title')}
        subtitle={t('cafe.subtitle')}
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
          <FeedSkeleton count={2} />
        ) : (
          <ul className="card divide-y divide-line-soft">
            {menu.map((item) => {
              const title = item.title[locale] || item.title.en;
              const affordable = spendable >= item.cost;
              return (
                <li key={item.id} className="flex items-center gap-4 px-5 py-3.5">
                  <span className="min-w-0 flex-1 truncate text-lg font-semibold text-ink">
                    {title}
                  </span>
                  <span className={cn('shrink-0 text-md text-muted', mono)}>
                    <bdi>{formatKudos(item.cost, locale)}</bdi>
                  </span>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={!affordable}
                    busy={request.isPending}
                    onClick={() => void buy(item.id, title)}
                  >
                    {affordable ? t('cafe.buy') : t('rewards.notEnough')}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <p className="mt-4 max-w-[52ch] text-sm text-muted-2">{t('cafe.refund')}</p>
    </div>
  );
}

/** Whole minutes, floored at zero. A voucher is never "-1 minutes" left. */
function minutesUntil(iso: string): number {
  return Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 60_000));
}
