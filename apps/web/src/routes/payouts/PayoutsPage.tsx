import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Amount } from '@/components/primitives/Amount';
import { Button } from '@/components/primitives/Button';
import { EmptyState } from '@/components/primitives/EmptyState';
import { Skeleton } from '@/components/primitives/Skeleton';
import { cn } from '@/lib/cn';
import { formatDateTime, formatNumber, formatToman, numericFontClass } from '@/lib/format';
import { toast } from '@/components/primitives/Toast';
import { useAdminPayouts, useDecidePayout } from '@/data/queries';
import { useLocale } from '@/stores/ui';
import type { PayoutDto, PayoutStatus } from '@/data/types';

/**
 * The payout queue — the only screen in Kudora that ends with money leaving a
 * bank account.
 *
 * Three deliberate frictions, each one the answer to a way this goes wrong:
 *
 *   1. **Approve and pay are separate buttons.** Approving is a promise and is
 *      reversible; recording a transfer is neither. Collapsing them into "pay"
 *      would mean one click stands for a decision and an irreversible act.
 *   2. **The transfer reference is required.** A payment nobody can match to a
 *      statement line is a payment nobody can prove was made.
 *   3. **A rejection needs a reason.** The café reads it, and "no" with no
 *      explanation is how a supplier relationship becomes a phone call.
 *
 * The frozen rate is shown on every row rather than the current one, because
 * they can differ — and the row's own rate is what will be paid.
 */
const FILTERS: readonly (PayoutStatus | 'OPEN')[] = ['OPEN', 'PAID', 'REJECTED', 'CANCELLED'];

export default function PayoutsPage() {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<PayoutStatus | 'OPEN'>('OPEN');
  const payouts = useAdminPayouts(filter);

  return (
    <div className="page-shell screen-enter">
      <header>
        <h1 className="text-[26px] leading-8 font-bold tracking-[-0.03em] text-ink">
          {t('payouts.title')}
        </h1>
        <p className="mt-1.5 max-w-[62ch] text-md text-muted">{t('payouts.subtitle')}</p>
      </header>

      <div className="mt-5 flex flex-wrap gap-1.5" role="tablist">
        {FILTERS.map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={filter === value}
            onClick={() => setFilter(value)}
            className={cn(
              'rounded-pill px-3.5 py-1.5 text-sm font-semibold',
              filter === value
                ? 'bg-accent-strong text-on-accent'
                : 'border border-line bg-surface text-muted',
            )}
          >
            {t(`payouts.filter.${value}`)}
          </button>
        ))}
      </div>

      {payouts.isPending ? (
        <Skeleton className="mt-5 h-40" />
      ) : payouts.data === undefined || payouts.data.length === 0 ? (
        <EmptyState icon="payouts" className="mt-5" title={t('payouts.empty')} body={t('payouts.emptyBody')} />
      ) : (
        <ul className="mt-5 grid gap-3">
          {payouts.data.map((payout) => (
            <PayoutCard key={payout.id} payout={payout} />
          ))}
        </ul>
      )}
    </div>
  );
}

function PayoutCard({ payout }: { payout: PayoutDto }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const mono = numericFontClass(locale);
  const decide = useDecidePayout();

  const [reason, setReason] = useState('');
  const [reference, setReference] = useState('');

  async function run(input: Parameters<typeof decide.mutateAsync>[0]): Promise<void> {
    try {
      await decide.mutateAsync(input);
      toast(t('payouts.done'), { tone: 'accent' });
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), { tone: 'danger' });
    }
  }

  const open = payout.status === 'REQUESTED' || payout.status === 'APPROVED';

  return (
    <li className="rounded-sheet border border-line bg-surface px-5 py-4 shadow-card">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <p className="text-md font-semibold text-ink">
            {payout.vendor === undefined
              ? t('payouts.unknownVendor')
              : payout.vendor.name[locale] || payout.vendor.name.en}
          </p>
          <p className="text-sm text-muted">
            {t('payouts.requestedBy', { name: payout.requestedBy.displayName })} ·{' '}
            {formatDateTime(payout.createdAt, locale)}
          </p>
        </div>
        <div className="text-end">
          <p className={cn('text-xl font-bold text-ink', mono)}>
            {formatToman(payout.amountToman, locale)}
          </p>
          <p className={cn('text-sm text-muted', mono)}>
            <Amount value={payout.coins} /> ·{' '}
            {/* The rate this request was FROZEN at, which may not be today's. */}
            {t('payouts.atRate', { rate: formatNumber(payout.rateTomanPerKudo, locale) })}
          </p>
        </div>
      </div>

      <p className={cn('mt-2 text-sm text-muted', mono)} dir="ltr">
        {payout.bankAccountHolder ?? '—'} · {payout.bankIban ?? '—'}
      </p>

      {payout.decisionNote !== null && (
        <p className="mt-2 rounded-panel bg-surface-alt px-3 py-2 text-sm text-ink">
          {payout.decisionNote}
        </p>
      )}
      {payout.paymentReference !== null && (
        <p className={cn('mt-2 text-sm text-accent-strong', mono)} dir="ltr">
          {t('settlement.reference')}: {payout.paymentReference}
        </p>
      )}

      {open && (
        <div className="mt-4 grid gap-3 border-t border-line pt-4">
          {payout.status === 'REQUESTED' && (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                size="sm"
                disabled={decide.isPending}
                onClick={() => void run({ action: 'approve', id: payout.id, note: null })}
              >
                {t('payouts.approve')}
              </Button>
            </div>
          )}

          {payout.status === 'APPROVED' && (
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex-1">
                <span className="block text-sm font-semibold text-ink">
                  {t('payouts.referenceLabel')}
                </span>
                <input
                  className={cn('field mt-1 w-full', mono)}
                  value={reference}
                  onChange={(event) => setReference(event.target.value)}
                  placeholder={t('payouts.referencePlaceholder')}
                  dir="ltr"
                />
              </label>
              <Button
                variant="primary"
                size="sm"
                disabled={reference.trim().length === 0 || decide.isPending}
                onClick={() => void run({ action: 'paid', id: payout.id, reference: reference.trim() })}
              >
                {t('payouts.markPaid')}
              </Button>
            </div>
          )}

          <div className="flex flex-wrap items-end gap-2">
            <label className="flex-1">
              <span className="block text-sm font-semibold text-ink">
                {t('payouts.reasonLabel')}
              </span>
              <input
                className="field mt-1 w-full"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder={t('payouts.reasonPlaceholder')}
              />
            </label>
            <Button
              variant="danger"
              size="sm"
              disabled={reason.trim().length < 3 || decide.isPending}
              onClick={() => void run({ action: 'reject', id: payout.id, reason: reason.trim() })}
            >
              {t('payouts.reject')}
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}
