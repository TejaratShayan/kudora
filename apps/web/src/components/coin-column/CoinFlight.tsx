import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';
import confetti from 'canvas-confetti';
import { motion as motionTokens, palette } from '@kudora/shared';

import { useReadingSign } from '@/stores/ui';

export interface FlightSpec {
  /** Where the coins leave from — the top of the stack. */
  from: { x: number; y: number };
  /** Where they land — the recipient's avatar. */
  to: { x: number; y: number };
  /** How many discs to draw. Capped; six coins already reads as "a handful". */
  coins: number;
  size: number;
}

interface CoinFlightProps {
  spec: FlightSpec | null;
  onComplete: () => void;
}

const MAX_DISCS = 6;

/**
 * The send moment (DESIGN.md §3.3).
 *
 * Held coins arc along a quadratic path to the recipient's avatar, the card
 * pulses jade, and confetti fires ONCE from the impact point. ~900ms total, one
 * moment, then stillness — nothing else in the app is allowed to animate within
 * 200px of it.
 *
 * DIRECTION. The arc bulges and travels in the READING direction: right in
 * English, left in Persian. That is not a mirror of the layout — the coordinates
 * come from real element rects, which are already correct in either direction —
 * it is the arc's *bulge* that has to be told which way "forward" is, and that
 * is the single `sign` below.
 *
 * This component is never rendered under reduced motion. Its substitute is not
 * a still version of itself: the balance updates instantly and a toast names
 * who received the Kudos, which is the information the flight was carrying.
 */
export function CoinFlight({ spec, onComplete }: CoinFlightProps) {
  const sign = useReadingSign();

  useEffect(() => {
    if (!spec) return;
    const timer = setTimeout(() => {
      // Confetti at the impact point, in viewport-normalised coordinates.
      void confetti({
        particleCount: 46,
        spread: 62,
        startVelocity: 26,
        ticks: 90,
        scalar: 0.85,
        origin: {
          x: spec.to.x / window.innerWidth,
          y: spec.to.y / window.innerHeight,
        },
        // canvas-confetti paints to a raw canvas, so it cannot read a CSS
        // variable — this is the one place a colour has to arrive as a literal,
        // and it arrives FROM the shared token file rather than being typed out.
        colors: [palette.marigold, palette.jade, palette.blush],
        disableForReducedMotion: true,
      });
      onComplete();
    }, motionTokens.coinFlightMs);

    return () => clearTimeout(timer);
  }, [spec, onComplete]);

  if (!spec || typeof document === 'undefined') return null;

  const dx = spec.to.x - spec.from.x;
  const dy = spec.to.y - spec.from.y;
  const count = Math.max(1, Math.min(spec.coins, MAX_DISCS));

  return createPortal(
    <div className="pointer-events-none fixed inset-0 z-70" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => {
        // Each coin takes a slightly different arc so it reads as a handful
        // thrown, not a rigid formation.
        const bulge = 54 + i * 9;
        const jitter = (i - count / 2) * 6;

        return (
          <motion.span
            key={i}
            className="coin-disc absolute"
            style={{
              width: spec.size,
              height: spec.size,
              left: spec.from.x - spec.size / 2,
              top: spec.from.y - spec.size / 2,
            }}
            initial={{ x: 0, y: 0, scale: 1, opacity: 1, rotate: 0 }}
            animate={{
              x: [0, dx * 0.5 + sign * bulge * 0.4, dx + jitter],
              y: [0, dy * 0.5 - bulge, dy],
              scale: [1, 1.04, 0.55],
              opacity: [1, 1, 0],
              rotate: [0, sign * 90, sign * 220],
            }}
            transition={{
              duration: motionTokens.coinFlightMs / 1000,
              times: [0, 0.55, 1],
              ease: [0.16, 1, 0.3, 1],
              delay: i * 0.05,
            }}
          />
        );
      })}
    </div>,
    document.body,
  );
}

/** Centre of an element in viewport coordinates. */
export function centreOf(el: Element | null): { x: number; y: number } | null {
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}
