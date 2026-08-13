import { useTranslation } from 'react-i18next';

import { Bidi } from '@/components/primitives/Bidi';
import { Amount } from '@/components/primitives/Amount';
import { EmptyState } from '@/components/primitives/EmptyState';
import { Skeleton } from '@/components/primitives/Skeleton';
import { cn } from '@/lib/cn';
import { formatDateTime, formatDelta, numericFontClass } from '@/lib/format';
import { useCounterLedger, useCounterSales } from '@/data/queries';
import { useLocale } from '@/stores/ui';

/**
 * What this counter has served, and every coin movement behind the balance.
 *
 * Two lists rather than one, because they answer different questions. "What did
 * we sell today" is the operator's question; "why is the balance that number" is
 * the one that gets asked when a payout does not match expectations, and it can
 * only be answered by the ledger.
 *
 * The buyer's display name appears here. That is a deliberate widening of the
 * café panel, decided because the operator served that person face to face and
 * saw the name at the counter anyway, and because "you rang that up twice" is
 * unresolvable without it. It is the display name only — no department, no
 * balance, no identifier.
 */
export default function CounterHistoryPage() {
  const { t } = useTranslation();
  const locale = useLocale();
  const mono = numericFontClass(locale);

  const sales = useCounterSales();
  const ledger = useCounterLedger();

  if (sales.isPending) return <Skeleton className="h-64" />;
  if (sales.isError) {
    return <EmptyState icon="vendors" tone="alert" title={t('settlement.noVendor')} body={t('settlement.noVendorBody')} />;
  }

  return (
    <div className="page-shell screen-enter mx-auto max-w-[720px]">
      <header>
        <h1 className="text-[28px] leading-9 font-[750] tracking-[-0.03em] text-ink">
          {t('settlement.historyPageTitle')}
        </h1>
        <p className="mt-1.5 max-w-[52ch] text-md text-muted">{t('settlement.historyPageBody')}</p>
      </header>

      <section className="mt-6">
        <h2 className="text-lg font-bold text-ink">{t('settlement.served')}</h2>
        {sales.data === undefined || sales.data.length === 0 ? (
          <p className="mt-2 text-md text-muted">{t('settlement.nothingServed')}</p>
        ) : (
          <ul className="mt-3 divide-y divide-line rounded-sheet border border-line bg-surface shadow-card">
            {sales.data.map((sale) => (
              <li key={sale.id} className="flex items-center gap-3 px-5 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-md font-semibold text-ink">
                    {sale.reward.title[locale] || sale.reward.title.en}
                  </p>
                  <p className="truncate text-sm text-muted">
                    <Bidi>{sale.user.displayName}</Bidi>
                    {sale.fulfilledAt !== null && ` · ${formatDateTime(sale.fulfilledAt, locale)}`}
                  </p>
                </div>
                <span className={cn('text-md font-semibold text-ink', mono)}>
                  <Amount value={sale.cost} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-6">
        <h2 className="text-lg font-bold text-ink">{t('settlement.ledgerTitle')}</h2>
        <p className="mt-1 text-sm text-muted">{t('settlement.ledgerBody')}</p>
        {ledger.data === undefined || ledger.data.length === 0 ? (
          <p className="mt-2 text-md text-muted">{t('settlement.ledgerEmpty')}</p>
        ) : (
          <ul className="mt-3 divide-y divide-line rounded-sheet border border-line bg-surface shadow-card">
            {ledger.data.map((row) => (
              <li key={row.id} className="flex items-center gap-3 px-5 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-md font-semibold text-ink">
                    {t(`settlement.ledgerType.${row.type}`)}
                  </p>
                  <p className="text-sm text-muted">{formatDateTime(row.createdAt, locale)}</p>
                </div>
                <div className="text-end">
                  {/* A zero delta is a transition, not a movement — PAYOUT rows
                      exist to record that a hold became a payment. */}
                  <span
                    className={cn(
                      'text-md font-semibold',
                      row.delta > 0 ? 'text-accent-strong' : row.delta < 0 ? 'text-ink' : 'text-muted',
                      mono,
                    )}
                  >
                    {row.delta === 0 ? '—' : formatDelta(row.delta, locale)}
                  </span>
                  <p className={cn('text-sm text-muted-2', mono)}>
                    <Amount value={row.balanceAfter} />
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
