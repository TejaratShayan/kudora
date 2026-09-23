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
export function BalanceCard({ me, wallet }: { me: MeBundle; wallet: WalletDto | null }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const mono = numericFontClass(locale);

  const { period } = me;

  /*
   * No wallet is a REAL state, not an error: `GET /me` returns null until the
   * first allowance grant, and on a deployment with no open period that is
   * everyone. This used to render nothing at all, on the reasoning that a card
   * of zeroes reads as "your allowance is spent" when the truth is "it has not
   * been granted". That reasoning still holds — which is why the figures are
   * dashes and a sentence says why, rather than zeroes. What does not hold is
   * hiding the card: an empty sidebar answers the question "where are my
   * balances" with silence.
   */
  if (wallet === null) return <EmptyBalances />;

  /**
   * The allowance actually granted, summed from the ledger by `/me`.
   *
   * This used to be `max(period.defaultAmount, givingBalance)` — the period's
   * default standing in for the personal allowance. For anybody on a role or
   * department rule the allowance is HIGHER than the default, so the max picked
   * the current balance and `given` came out zero. Every administrator and every
   * team lead saw "0 given this month" no matter how much they had sent.
   *
   * The fallback stays for a bundle served by an older API, where the same
   * approximation is still better than nothing.
   */
  const granted = wallet.granted ?? Math.max(period?.defaultAmount ?? 0, wallet.givingBalance);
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

      {/*
        "TO SPEND", not "EARNED", and the relabel is the fix rather than the
        cosmetics around it.

        `earnedBalance` is a SPENDABLE BALANCE. A celebration grant adds to it
        without being a recognition, redeeming a reward takes from it, and the
        rollover carries it into next month — so it cannot equal what the
        leaderboard says somebody earned, and never could. Under the word
        "earned", one click from a board headed with the same word, people
        compared them and reported the difference as a bug. Three times.

        Both numbers are now on the card: what you can spend, and what the board
        ranks you on, which `/me` gets from the function the board itself calls.
      */}
      <span className="label-caps">{t('wallet.toSpend')}</span>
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

      {/*
        Mirrors "given this month" under the block above: a balance, then the
        flow that explains it. Absent on a bundle from an older API rather than
        rendered as zero — "nobody has thanked you this season" is a sentence
        this card must not say by accident.
      */}
      {wallet.earnedThisSeason !== undefined && (
        <p className="mt-1.5 text-xs text-muted-2">
          <bdi className={mono}>{formatKudos(wallet.earnedThisSeason, locale)}</bdi>{' '}
          {t('wallet.earnedThisSeason')}
        </p>
      )}
    </div>
  );
}

/**
 * The same card with nothing in it yet, and the reason spelled out.
 *
 * Deliberately dashes rather than zeroes. Zero is a fact about a wallet that
 * exists; this wallet does not, and the difference is the difference between
 * "you have spent it all" and "nobody has been given any". The second is an
 * administrator's problem — an allowance period has to be opened — and the
 * sentence is what tells them to go and do it.
 */
function EmptyBalances() {
  const { t } = useTranslation();

  return (
    <div
      className="rounded-panel border border-line p-3.5"
      style={{
        background:
          'linear-gradient(180deg, var(--color-surface), var(--color-surface-head))',
      }}
    >
      <span className="label-caps">{t('wallet.toGive')}</span>
      <p className="mt-1 text-[26px] leading-8 font-semibold tracking-[-0.02em] text-muted-3">—</p>

      <hr className="my-3 border-0 border-t border-line-soft" />

      <span className="label-caps">{t('wallet.toSpend')}</span>
      <p className="mt-1 text-[26px] leading-8 font-semibold tracking-[-0.02em] text-muted-3">—</p>

      <p className="mt-3 text-xs font-semibold text-ink">{t('wallet.notGranted')}</p>
      <p className="mt-0.5 text-xs text-muted-2">{t('wallet.notGrantedHint')}</p>
    </div>
  );
}
