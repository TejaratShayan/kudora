import { cn } from '@/lib/cn';
import { formatKudos, formatDelta, numericFontClass } from '@/lib/format';
import { useLocale } from '@/stores/ui';
import { useCountUp, usePrefersReducedMotion } from '@/lib/hooks';

export type WalletTone = 'giving' | 'earned' | 'quiet' | 'inherit';

interface AmountProps {
  value: number;
  /**
   * `giving` is marigold, `earned` is jade — always, everywhere. `quiet` is the
   * feed card's top-right amount, which is deliberately unemphatic because the
   * message is the product and the number loses every tension with it.
   */
  tone?: WalletTone;
  signed?: boolean;
  /** Count-up is the default for balances; off for static table cells. */
  animate?: boolean;
  className?: string;
}

const TONE: Record<WalletTone, string> = {
  giving: 'text-giving',
  earned: 'text-earned',
  quiet: 'text-text-faint',
  inherit: '',
};

/**
 * Every Kudos figure in the app renders through here, for three reasons:
 *
 *  - Persian digits. `fa` gets ۰-۹ via Intl, and because IBM Plex Mono has no
 *    Persian digits at all, the numeric FACE switches with the locale too —
 *    Vazirmatn with `tnum` — while tabular alignment survives in both.
 *  - Bidi. The Kudo symbol `ᵏ` is a trailing modifier letter; without a <bdi>
 *    it jumps to the wrong side of the number in an RTL paragraph.
 *  - Count-up. §5 says "every number, always" — 600ms, ease-out, tabular. Under
 *    reduced motion the final value renders immediately, which loses nothing:
 *    the number was the information, the count was the decoration.
 */
export function Amount({
  value,
  tone = 'inherit',
  signed = false,
  animate = false,
  className,
}: AmountProps) {
  const locale = useLocale();
  const reduced = usePrefersReducedMotion();
  const shown = useCountUp(value, 600, animate && !reduced);

  const text = signed ? formatDelta(shown, locale) : formatKudos(shown, locale);

  return (
    <bdi className={cn(numericFontClass(locale), TONE[tone], className)}>{text}</bdi>
  );
}
