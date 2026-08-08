import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { Popover } from '@/components/primitives/Popover';
import { Amount } from '@/components/primitives/Amount';
import { CoinColumn } from '@/components/coin-column/CoinColumn';
import { coinsLeft } from '@/components/coin-column/geometry';
import { daysUntil } from '@/lib/format';

interface HeaderWalletProps {
  total: number;
  remaining: number;
  /** Earned minus held — what is actually spendable in the store. */
  earned: number;
  closesAt: string;
  denomination: number;
}

/**
 * Both wallets in the header, and the ambient Coin Column behind them.
 *
 * WHY A POPOVER. The ambient column is ~142px tall by design: twenty countable
 * coins do not fit in a 64px header, and squashing them into six would destroy
 * the one property the element exists for. So the header carries a compact,
 * always-visible READ of both balances, and the full ambient column is one
 * click away from every route — while the Wall keeps it persistently in the
 * left rail, exactly as DESIGN.md §4 lays out.
 *
 * The compact read still obeys the semantic rule that survives greyscale: the
 * giving wallet is MARIGOLD COINS, the earned wallet is a JADE BAR. They differ
 * in hue and in shape, so nobody has to remember which colour meant which.
 */
export function HeaderWallet({
  total,
  remaining,
  earned,
  closesAt,
  denomination,
}: HeaderWalletProps) {
  const { t } = useTranslation();
  const left = coinsLeft(remaining, denomination);
  const days = daysUntil(closesAt);

  return (
    <Popover
      label={t('a11y.coinColumn')}
      className="w-64"
      trigger={(props) => (
        <button
          type="button"
          {...props}
          className="flex h-10 items-center gap-3 rounded-chip border border-border px-3 transition-colors hover:border-border-strong"
        >
          {/* GIVING: coins. Three edge-on coins is a glyph, not a count — the
              count is the number beside it and the column inside the popover. */}
          <span className="flex items-center gap-1.5">
            <span aria-hidden="true" className="flex flex-col gap-[2px]">
              {[0, 1, 2].map((i) => (
                <span
                  key={i}
                  className={cn('coin-edge block', left <= i && 'coin-slot')}
                  style={{ width: 14, height: 4 }}
                />
              ))}
            </span>
            <Amount value={remaining} tone="giving" animate className="text-sm font-medium" />
          </span>

          <span className="h-5 w-px bg-border" aria-hidden="true" />

          {/* EARNED: a bar. Never coins. */}
          <span className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="block rounded-chip bg-jade"
              style={{ width: 4, height: 16 }}
            />
            <Amount value={earned} tone="earned" animate className="text-sm font-medium" />
          </span>
        </button>
      )}
    >
      <div className="flex items-start gap-4">
        <CoinColumn
          scale="ambient"
          total={total}
          remaining={remaining}
          denomination={denomination}
          closesAt={closesAt}
          caption={false}
        />

        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <div>
            <p className="text-xs text-text-muted">{t('wallet.giving')}</p>
            <Amount value={remaining} tone="giving" className="text-xl font-semibold" />
            <p className="text-xs text-text-faint">
              {t('coins.remaining', { count: left })} · {t('wallet.daysLeft', { count: days })}
            </p>
            <p className="mt-1 text-xs text-text-faint">{t('wallet.expiresNote')}</p>
          </div>

          <div className="border-t border-border pt-3">
            <p className="text-xs text-text-muted">{t('wallet.earned')}</p>
            <div className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="block h-4 w-1 rounded-chip bg-jade"
              />
              <Amount value={earned} tone="earned" className="text-xl font-semibold" />
            </div>
            <p className="mt-1 text-xs text-text-faint">{t('wallet.earnedNote')}</p>
          </div>
        </div>
      </div>
    </Popover>
  );
}
