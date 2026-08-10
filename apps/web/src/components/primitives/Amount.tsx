import { cn } from '@/lib/cn';
import { formatKudos, formatDelta, numericFontClass } from '@/lib/format';
import { useLocale } from '@/stores/ui';
import { useCountUp, usePrefersReducedMotion } from '@/lib/hooks';

export type AmountTone = 'earned' | 'warn' | 'quiet' | 'inherit';

interface AmountProps {
  value: number;
  /**
   * `earned` is the green — balances, leaderboard values, costs you can pay.
   * `quiet` is the feed card's amount, which is deliberately unemphatic: the
   * message is the product, and a loud number wins an argument with it that it
   * should not be having.
   */
  tone?: AmountTone;
  signed?: boolean;
  /** Count-up is for balances that change under you; off for static cells. */
  animate?: boolean;
  className?: string;
}

const TONE: Record<AmountTone, string> = {
  earned: 'text-accent-strong',
  warn: 'text-warn',
  quiet: 'text-muted-3',
  inherit: '',
};

/**
 * Every Kudos figure in the app renders through here, for three reasons:
 *
 *  - Persian digits. `fa` gets ۰-۹ via Intl, and because JetBrains Mono has no
 *    Persian digits at all, the numeric FACE switches with the locale too —
 *    Vazirmatn with `tnum` — while tabular alignment survives in both.
 *  - Bidi. The Kudo symbol `ᵏ` is a trailing modifier letter; without a <bdi>
 *    it jumps to the wrong side of the number in a right-to-left paragraph.
 *  - Count-up on a balance that just moved, so a spend is visibly a spend. Under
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

  return <bdi className={cn(numericFontClass(locale), TONE[tone], className)}>{text}</bdi>;
}
