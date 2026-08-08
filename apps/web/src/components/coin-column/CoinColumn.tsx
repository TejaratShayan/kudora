import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { motion as motionTokens, coinColumn as coinTokens } from '@kudora/shared';

import { cn } from '@/lib/cn';
import { usePrefersReducedMotion, useOnScreen } from '@/lib/hooks';
import { useLocale } from '@/stores/ui';
import { formatKudos, formatNumber, daysUntil } from '@/lib/format';
import { Amount } from '@/components/primitives/Amount';

import { computeLayout, coinsLeft, heldClusterOffsets, SCALES, type CoinScale } from './geometry';
import { PeriodRing } from './PeriodRing';

const SPRING_COIN = {
  type: 'spring' as const,
  stiffness: motionTokens.springCoin.stiffness,
  damping: motionTokens.springCoin.damping,
};

/** Reduced-motion split: how far the held group is lifted off the remainder. */
const SPLIT_GAP = 18;

export interface CoinColumnProps {
  scale?: CoinScale;
  /** Allowance for the period. Twenty slots at 500ᵏ / 25ᵏ. */
  total: number;
  /** Giving balance, INCLUDING anything currently held. */
  remaining: number;
  /** Amount picked up in the composer but not yet sent. */
  held?: number;
  denomination?: number;
  /** ISO instant the period closes. Draws the ring at the profile scale. */
  closesAt?: string;
  /** True for one beat when a send would exceed the balance. */
  overdraft?: boolean;
  /** Interactive scale: clicking coin i proposes (i+1) x denomination. */
  onPick?: (amount: number) => void;
  /** Show the amount / coins-left caption under the column. */
  caption?: boolean;
  className?: string;
}

/**
 * THE COIN COLUMN — the signature element (DESIGN.md §3).
 *
 * Not a progress bar. A 500ᵏ allowance is TWENTY DISCRETE 25ᵏ COINS, drawn as a
 * stack you can count, because "I have 14 coins left" is a thought a person can
 * have and "I have 68% of my budget" is not.
 *
 * The visual grammar, which is also the colour-blind and greyscale fallback:
 *
 *   stacked coin  = seen EDGE-ON, a minted bar        "still mine"
 *   held coin     = seen FACE-ON, a disc              "in my hand right now"
 *   spent slot    = an empty, dimmed slot             "this one already left"
 *
 * The slots are ALWAYS all twenty. What you have given away this period is
 * visible as absence at the top of the column, which is the whole point: the
 * allowance is something that leaves you, and at period close what is left
 * dissolves rather than rolling over.
 *
 * ── Behaviour ──────────────────────────────────────────────────────────────
 *  idle      a slow marigold specular sweep crosses the minted edges (8s). It
 *            pauses when the column scrolls off-screen and never runs while
 *            coins are held — nothing competes with the thing you are doing.
 *  choosing  coins DETACH FROM THE TOP of the stack and rise into a held
 *            cluster, one at a time, on spring.coin. The bar they left becomes
 *            an empty slot in the same beat. You are physically picking coins up.
 *  overdraft the stack refuses: a short damped shake, and the caption reads
 *            "only 340ᵏ available" in blush-ink. No red, no dialog.
 *
 * ── Reduced motion ─────────────────────────────────────────────────────────
 * Not "the same thing without movement" — a STATIC SPLIT STACK. The held coins
 * are drawn separated from the remainder by a labelled gap, so the information
 * the lift was carrying ("these N are in your hand, these M are still yours")
 * survives in the layout instead of in the animation. Counts swap instantly.
 */
export function CoinColumn({
  scale = 'ambient',
  total,
  remaining,
  held = 0,
  denomination = coinTokens.denomination,
  closesAt,
  overdraft = false,
  onPick,
  caption = true,
  className,
}: CoinColumnProps) {
  const { t } = useTranslation();
  const locale = useLocale();
  const reduced = usePrefersReducedMotion();
  const columnRef = useRef<HTMLDivElement>(null);
  const onScreen = useOnScreen(columnRef, '80px');

  const layout = computeLayout({ scale, total, remaining, held, denomination });
  const { spec, slots, stackedWhole, stackedFraction, heldWhole, heldFraction } = layout;

  const remainingCoins = coinsLeft(remaining, denomination);
  const heldCoins = heldWhole + (heldFraction > 0 ? 1 : 0);
  const stackedOccupied = stackedWhole + (stackedFraction > 0 ? 1 : 0);

  /* Overdraft is a one-shot; a key change is what re-triggers the CSS shake. */
  const [shakeKey, setShakeKey] = useState(0);
  useEffect(() => {
    if (overdraft) setShakeKey((k) => k + 1);
  }, [overdraft]);

  // Pre-formatted rather than interpolated as raw numbers: a Persian screen
  // reader should hear "۱۴ سکه از ۲۰", not Latin digits inside Persian text.
  const valueText = t('coins.valueText', {
    remaining: formatNumber(remainingCoins, locale),
    total: formatNumber(slots, locale),
    amount: formatKudos(remaining, locale),
  });

  const showSplit = reduced && heldCoins > 0;
  const splitOffset = (index: number): number =>
    showSplit && index >= stackedOccupied ? -SPLIT_GAP : 0;

  const clusterOffsets = heldClusterOffsets(Math.min(heldCoins, spec.maxHeldShown), spec);
  const overflowHeld = Math.max(0, heldCoins - spec.maxHeldShown);

  return (
    <div className={cn('inline-flex flex-col items-center gap-2', className)}>
      <div className="relative" style={{ width: spec.width }}>
        {scale === 'profile' && closesAt && (
          <PeriodRing
            size={spec.width + 26}
            height={layout.height + 26}
            remainingDays={daysUntil(closesAt)}
          />
        )}

        <div
          ref={columnRef}
          key={shakeKey}
          role="meter"
          aria-label={t('a11y.coinColumn')}
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={remaining}
          aria-valuetext={valueText}
          className={cn(
            'relative',
            overdraft && !reduced && 'overdraft-shake',
            onPick && 'cursor-pointer',
          )}
          style={{ width: spec.width, height: layout.height }}
        >
          {/* ── Stack: one element per slot, always all of them ───────────── */}
          {Array.from({ length: slots }, (_, i) => {
            const isWhole = i < stackedWhole;
            const isPartial = i === stackedWhole && stackedFraction > 0;
            // In the split (reduced-motion) rendering the held coins stay drawn
            // as bars, lifted above the gap, instead of becoming discs.
            const isHeldBar = showSplit && i >= stackedOccupied && i < stackedOccupied + heldCoins;
            const filled = isWhole || isPartial || isHeldBar;

            const widthPct = isPartial ? 34 + 66 * stackedFraction : 100;
            const top = layout.slotY(i) + splitOffset(i);

            /**
             * The bar is positioned relative to whatever contains it: the column
             * when it is decorative, or the hit-target button when the column is
             * interactive. `nested` is what keeps it from being offset twice.
             */
            const bar = (nested: boolean) => (
              <motion.div
                aria-hidden="true"
                className={cn(
                  'absolute',
                  filled ? 'coin-edge' : 'coin-slot',
                  isHeldBar && 'opacity-95',
                )}
                style={{
                  top: nested ? 0 : top,
                  height: spec.coinHeight,
                  insetInlineStart: `${(100 - widthPct) / 2}%`,
                  width: `${widthPct}%`,
                }}
                initial={false}
                animate={{ opacity: filled ? 1 : 0.55 }}
                transition={reduced ? { duration: 0 } : SPRING_COIN}
              />
            );

            if (!onPick) return <div key={i}>{bar(false)}</div>;

            return (
              <button
                key={i}
                type="button"
                onClick={() => onPick((i + 1) * denomination)}
                // "Set the amount to eight coins" is the actual action, so the
                // label is the amount, not the coin's index.
                aria-label={formatKudos((i + 1) * denomination, locale)}
                className="absolute start-0 end-0 rounded-coin"
                style={{ top, height: spec.coinHeight }}
              >
                {bar(true)}
              </button>
            );
          })}

          {/* ── The labelled gap. This IS the reduced-motion fallback. ────── */}
          {showSplit && (
            <div
              className="absolute start-0 end-0 flex items-center gap-1"
              style={{ top: layout.slotY(stackedOccupied) + spec.coinHeight - SPLIT_GAP / 2 }}
            >
              <span className="h-px flex-1 border-t border-dashed border-giving/60" aria-hidden="true" />
              <span className="text-xs font-medium whitespace-nowrap text-giving">
                {t('coins.heldGap')}
              </span>
              <span className="h-px flex-1 border-t border-dashed border-giving/60" aria-hidden="true" />
            </div>
          )}

          {/* ── Held cluster: coins in your hand, face-on ─────────────────── */}
          {!reduced && spec.maxHeldShown > 0 && (
            <AnimatePresence initial={false}>
              {clusterOffsets.map((offset, i) => {
                const restingTop = spec.heldZone - spec.discSize + offset.y;
                // Travel is expressed as a transform, not as `top`, so the lift
                // stays on the compositor even with eight coins in the air.
                const fromStack = { y: layout.detachY - restingTop, opacity: 0, scale: 0.55, rotate: 0 };

                return (
                  <motion.div
                    key={`held-${i}`}
                    aria-hidden="true"
                    className="coin-disc absolute"
                    style={{
                      width: spec.discSize,
                      height: spec.discSize,
                      top: restingTop,
                      // Logical inset: the cluster fans in the reading direction,
                      // so in Persian it grows leftward without a mirror sheet.
                      insetInlineStart: 4 + offset.x,
                    }}
                    // A coin ENTERS from exactly where it detached: the stack top.
                    initial={fromStack}
                    animate={{ y: 0, opacity: 1, scale: 1, rotate: offset.rotate }}
                    exit={fromStack}
                    transition={{ ...SPRING_COIN, delay: Math.min(i * 0.035, 0.2) }}
                  />
                );
              })}
            </AnimatePresence>
          )}

          {overflowHeld > 0 && !reduced && (
            <span
              className="absolute text-xs font-medium text-giving tabular"
              style={{ top: 0, insetInlineEnd: 0 }}
              aria-hidden="true"
            >
              +{overflowHeld}
            </span>
          )}

          {/* Decorative only; never runs while coins are held or off-screen. */}
          {!reduced && heldCoins === 0 && (
            <span
              className="coin-specular"
              aria-hidden="true"
              style={{ animationPlayState: onScreen ? 'running' : 'paused' }}
            />
          )}
        </div>
      </div>

      {caption && (
        <div className="flex flex-col items-center gap-0.5 text-center">
          <Amount
            value={remaining}
            tone="giving"
            animate
            className={cn(scale === 'interactive' ? 'text-xl font-semibold' : 'text-sm font-medium')}
          />

          <span className="text-xs text-text-muted">
            {t('coins.remaining', { count: remainingCoins })}
          </span>

          {closesAt && (
            <span className="text-xs text-text-faint">
              {t('wallet.daysLeft', { count: daysUntil(closesAt) })}
            </span>
          )}

          {/* Overdraft speaks in blush-ink, never red, and never as a dialog. */}
          {overdraft && (
            <span role="status" className="text-xs font-medium text-people">
              {t('coins.overdraft', { amount: formatKudos(remaining, locale) })}
            </span>
          )}
        </div>
      )}

      {/* Held changes are announced even when the meter's valuetext does not. */}
      <span className="sr-only" aria-live="polite">
        {heldCoins > 0 ? t('coins.held', { count: heldCoins }) : ''}
      </span>
    </div>
  );
}

export { SCALES };
