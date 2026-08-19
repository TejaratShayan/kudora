import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { useLocale } from '@/stores/ui';
import { daysLeftInJalaliMonth } from '@kudora/shared';

import { formatKudos, numericFontClass } from '@/lib/format';
import type { MeBundle, WalletDto } from '@/data/types';

/**
 * The two balances, side by side, doing opposite things.
 *
 * This card is the whole product model in 120px of sidebar: an allowance that
 * expires and cannot be kept, above a balance that never expires and is the only
 * thing you can spend. The expiry pill and the progress bar exist to make the
 * first of those unavoidable — an allowance that quietly evaporates at month end
 * is the single most common thing people are upset about in a recognition
 * product, and it is always because nobody told them.
 *
 * `wallet` is passed in already narrowed rather than read off `me`, because on
 * the bundle it is nullable and this card cannot render without it. The caller
 * decides whether there is a card at all; this component then never has to ask.
 */
export function BalanceCard({ me, wallet }: { me: MeBundle; wallet: WalletDto }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const mono = numericFontClass(locale);

  const { period } = me;

  /**
   * The allowance GRANTED this period is not on the bundle, so the period's
   * default stands in for it. That is right for most people and wrong for anyone
   * on a departmental override, where the bar would read slightly full or
   * slightly short. The figure beside it — what is left — is always exact, which
   * is why the bar is the decoration here and the number is the information.
   */
  const granted = Math.max(period?.defaultAmount ?? 0, wallet.givingBalance);
  const given = Math.max(0, granted - wallet.givingBalance);
  const progress = granted > 0 ? Math.min(1, given / granted) : 0;
  /*
   * Counted from the JALALI month, not from the stored `closesAt`.
   *
   * The allowance period is a Persian month — Mordad, not August — and the
   * figure people check this card for is "how long until my giving allowance
   * resets". Deriving it from the calendar rather than from a timestamp also
   * means a stale or mis-seeded `closesAt` cannot make the card lie, which is
   * exactly what it was doing: the mock's hardcoded date had it reading "4 days
   * left" on 20 Mordad, when the answer was 11.
   */
  void period;
  const daysLeft = daysLeftInJalaliMonth();

  return (
    <div
      className="rounded-panel border border-line p-3.5"
      /* Tokens, so the wallet is not a white card on a dark page. */
      style={{
        background:
          'linear-gradient(180deg, var(--color-surface), var(--color-surface-head))',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="label-caps">{t('wallet.toGive')}</span>
        <span
          className={cn(
            'rounded-[6px] border border-warn-line bg-warn-soft px-1.5 py-0.5',
            'text-2xs font-semibold text-warn',
            mono,
          )}
        >
          {t('wallet.daysLeft', { count: daysLeft })}
        </span>
      </div>

      <p className={cn('mt-1 text-[26px] leading-8 font-semibold tracking-[-0.02em] text-ink', mono)}>
        <bdi>{formatKudos(wallet.givingBalance, locale)}</bdi>
      </p>

      {/*
        Decorative, and marked as such: the caption under it carries the same
        fact in words, so a screen reader is not read a bar it cannot see.
      */}
      <div className="mt-2 h-1.5 overflow-hidden rounded-[6px] bg-line" aria-hidden="true">
        <div
          className="h-full rounded-[6px] bg-accent transition-[width] duration-progress ease-kudora"
          style={{ inlineSize: `${(progress * 100).toFixed(1)}%` }}
        />
      </div>
      <p className="mt-1.5 text-xs text-muted-2">
        <bdi className={mono}>{formatKudos(given, locale)}</bdi> {t('wallet.givenThisMonth')}
      </p>

      <hr className="my-3 border-0 border-t border-line-soft" />

      <span className="label-caps">{t('wallet.earned')}</span>
      <div className="mt-1 flex items-baseline justify-between gap-2">
        <p className={cn('text-[26px] leading-8 font-semibold tracking-[-0.02em] text-accent-strong', mono)}>
          <bdi>{formatKudos(wallet.earnedBalance, locale)}</bdi>
        </p>
        {/*
          "Reserved" is DISPLAY ONLY and must never be subtracted from the figure
          beside it. A redemption hold is posted to the ledger as a debit the
          moment it is taken, so the coins have already left `earnedBalance`;
          subtracting again would charge the same voucher twice. The handoff
          writes this as `spendable = earned − reserved`, which is true of its own
          mock and false of this ledger — the sentence people need is "45ᵏ is
          tied up in an open request", not "you have 45ᵏ less".
        */}
        {wallet.heldBalance > 0 && (
          <span className="text-xs text-muted-2">
            <bdi className={mono}>{formatKudos(wallet.heldBalance, locale)}</bdi>{' '}
            {t('wallet.reserved')}
          </span>
        )}
      </div>
    </div>
  );
}
