import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Amount } from '@/components/primitives/Amount';
import { Button } from '@/components/primitives/Button';
import { EmptyState } from '@/components/primitives/EmptyState';
import { Skeleton } from '@/components/primitives/Skeleton';
import { cn } from '@/lib/cn';
import { formatDateTime, formatNumber, formatToman, numericFontClass } from '@/lib/format';
import { useCancelPayout, useCounterPayouts, useCounterWallet, useRequestPayout } from '@/data/queries';
import { useLocale } from '@/stores/ui';
import { toast } from '@/components/primitives/Toast';
import type { PayoutDto } from '@/data/types';

/**
 * The café's own money: what it has earned, and asking to be paid it.
 *
 * ── Why this screen is careful about what it shows ───────────────────────────
 *
 * The counter panel exists on a shared device in a public space, which is why it
 * had exactly one screen for so long. This one widens that, so it stays narrow
 * where it counts: the bank account is displayed MASKED (the café cannot edit it
 * and does not need the digits), and nothing about any employee appears here at
 * all. What a passer-by can read is what the café itself is owed — which the
 * café already knows.
 *
 * The Toman figure beside the balance is INDICATIVE and says so, because the
 * amount that will actually be paid is frozen when the request is made. A screen
 * that quotes a number the request then quietly changes is how a supplier ends up
 * arguing about an invoice.
 */
export default function CounterWalletPage() {
  const { t } = useTranslation();
  const locale = useLocale();
  const mono = numericFontClass(locale);

  const wallet = useCounterWallet();
  const payouts = useCounterPayouts();
  const request = useRequestPayout();
  const cancel = useCancelPayout();

  const [amount, setAmount] = useState('');

  if (wallet.isPending) return <Skeleton className="h-64" />;
  if (wallet.isError || wallet.data === undefined) {
    return <EmptyState icon="alert" tone="alert" title={t('settlement.unavailable')} body={t('settlement.unavailableBody')} />;
  }

  const w = wallet.data;

  if (w.vendor === null) {
    // Told plainly rather than shown an empty wallet: the fix belongs to an
    // administrator, and the message has to say whose job it is.
    return <EmptyState icon="vendors" tone="alert" title={t('settlement.noVendor')} body={t('settlement.noVendorBody')} />;
  }

  const coins = Number(amount.replace(/[^\d]/g, ''));
  const valid = Number.isInteger(coins) && coins >= w.minimumCoins && coins <= w.coinBalance;

  async function submit(): Promise<void> {
    try {
      await request.mutateAsync(coins);
      setAmount('');
      toast(t('settlement.requested'), { tone: 'accent' });
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), { tone: 'danger' });
    }
  }

  return (
    <div className="page-shell screen-enter mx-auto max-w-[720px]">
      <header>
        <h1 className="text-[28px] leading-9 font-[750] tracking-[-0.03em] text-ink">
          {t('settlement.title')}
        </h1>
        <p className="mt-1.5 max-w-[52ch] text-md text-muted">
          {w.vendor.name[locale] || w.vendor.name.en}
        </p>
      </header>

      <section className="mt-6 rounded-sheet border border-line bg-surface px-7 py-7 shadow-card">
        <p className="text-sm font-semibold tracking-[0.04em] text-muted-2 uppercase">
          {t('settlement.available')}
        </p>
        <p className={cn('mt-2 text-6xl font-bold tracking-[-0.03em] text-ink', mono)}>
          <Amount value={w.coinBalance} />
        </p>
        <p className="mt-1.5 text-md text-muted">
          {t('settlement.indicative', { value: formatToman(w.valueToman, locale) })}
        </p>

        {w.heldBalance > 0 && (
          <p className="mt-3 rounded-panel bg-warn-soft px-3.5 py-2 text-sm text-warn">
            {t('settlement.held', { value: formatNumber(w.heldBalance, locale) })}
          </p>
        )}

        <dl className="mt-5 grid gap-2 border-t border-line pt-4 text-sm">
          <div className="flex justify-between gap-4">
            <dt className="text-muted">{t('settlement.rate')}</dt>
            <dd className={cn('text-ink', mono)}>{formatToman(w.tomanPerKudo, locale)}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted">{t('settlement.minimum')}</dt>
            <dd className={cn('text-ink', mono)}>{formatNumber(w.minimumCoins, locale)}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted">{t('settlement.account')}</dt>
            {/* Masked, deliberately — see the note at the top of this file. */}
            <dd className={cn('text-ink', mono)} dir="ltr">
              {w.bankIbanMasked ?? t('settlement.noAccount')}
            </dd>
          </div>
        </dl>
      </section>

      <section className="mt-5 rounded-sheet border border-line bg-surface px-7 py-7 shadow-card">
        <h2 className="text-lg font-bold text-ink">{t('settlement.requestTitle')}</h2>

        {!w.enabled ? (
          <p className="mt-2 text-md text-muted">{t('settlement.disabled')}</p>
        ) : w.bankIbanMasked === null ? (
          <p className="mt-2 text-md text-muted">{t('settlement.noAccountBody')}</p>
        ) : (
          <>
            <label className="mt-4 block text-sm font-semibold text-ink" htmlFor="payout-amount">
              {t('settlement.amountLabel')}
            </label>
            <input
              id="payout-amount"
              className={cn('field mt-1.5 w-full', mono)}
              inputMode="numeric"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              placeholder={String(w.minimumCoins)}
            />
            <p className="mt-1.5 text-sm text-muted">
              {coins > 0
                ? t('settlement.willReceive', {
                    value: formatToman(coins * w.tomanPerKudo, locale),
                  })
                : t('settlement.amountHint', { min: formatNumber(w.minimumCoins, locale) })}
            </p>
            <Button
              className="mt-4"
              variant="primary"
              size="touch"
              block
              disabled={!valid || request.isPending}
              onClick={() => void submit()}
            >
              {t('settlement.submit')}
            </Button>
            <Button
              className="mt-2"
              variant="ghost"
              size="touch"
              block
              disabled={w.coinBalance < w.minimumCoins}
              onClick={() => setAmount(String(w.coinBalance))}
            >
              {t('settlement.requestAll')}
            </Button>
          </>
        )}
      </section>

      <section className="mt-5">
        <h2 className="text-lg font-bold text-ink">{t('settlement.historyTitle')}</h2>
        {payouts.data === undefined || payouts.data.length === 0 ? (
          <p className="mt-2 text-md text-muted">{t('settlement.noRequests')}</p>
        ) : (
          <ul className="mt-3 grid gap-2">
            {payouts.data.map((payout) => (
              <PayoutRow
                key={payout.id}
                payout={payout}
                onCancel={
                  payout.status === 'REQUESTED'
                    ? () => {
                        cancel.mutate(payout.id);
                      }
                    : undefined
                }
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/**
 * PAID is the only state that reads as finished, so it is the only green one.
 * APPROVED is deliberately amber: the café has a promise, not the money.
 */
const PAYOUT_STATUS_STYLE: Record<PayoutDto['status'], string> = {
  PAID: 'bg-accent-soft text-accent-strong',
  APPROVED: 'bg-warn-soft text-warn',
  REQUESTED: 'bg-warn-soft text-warn',
  REJECTED: 'bg-danger-soft text-danger',
  CANCELLED: 'bg-surface-alt text-muted',
};

function PayoutRow({
  payout,
  onCancel,
}: {
  payout: PayoutDto;
  onCancel: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const locale = useLocale();
  const mono = numericFontClass(locale);

  return (
    <li className="rounded-panel border border-line bg-surface px-4 py-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={cn('text-lg font-bold text-ink', mono)}>
          {formatToman(payout.amountToman, locale)}
        </span>
        <span
          className={cn(
            'rounded-pill px-2.5 py-1 text-sm font-bold tracking-[0.03em] uppercase',
            PAYOUT_STATUS_STYLE[payout.status],
          )}
        >
          {t(`settlement.status.${payout.status}`)}
        </span>
      </div>
      <p className={cn('mt-1 text-sm text-muted', mono)}>
        {t('settlement.rowSummary', {
          coins: formatNumber(payout.coins, locale),
          rate: formatNumber(payout.rateTomanPerKudo, locale),
        })}
      </p>
      <p className="mt-0.5 text-sm text-muted-2">{formatDateTime(payout.createdAt, locale)}</p>

      {payout.decisionNote !== null && (
        <p className="mt-1.5 text-sm text-ink">{payout.decisionNote}</p>
      )}
      {payout.paymentReference !== null && (
        <p className={cn('mt-1.5 text-sm text-muted', mono)} dir="ltr">
          {t('settlement.reference')}: {payout.paymentReference}
        </p>
      )}

      {onCancel !== undefined && (
        <Button className="mt-3" variant="ghost" size="sm" onClick={onCancel}>
          {t('settlement.cancel')}
        </Button>
      )}
    </li>
  );
}
