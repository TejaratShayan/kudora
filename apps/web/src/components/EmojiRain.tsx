import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';

import { usePrefersReducedMotion } from '@/lib/hooks';
import type { EmojiBurstDto } from '@/data/types';

/**
 * Servatjoo mode: the emoji somebody threw at you, falling once.
 *
 * Three things make this bearable rather than obnoxious, and all three are the
 * point of the component:
 *
 *  1. IT PLAYS ONCE. The bursts are claimed from the server as they are shown,
 *     so the queue empties. Without that it replays on every navigation and the
 *     feature becomes something people ask to have turned off.
 *  2. IT IS `pointer-events: none` AND `aria-hidden`. Nothing here can be
 *     clicked, focused, or read out — it is confetti over a page somebody is
 *     trying to use, and it must not interrupt them.
 *  3. UNDER REDUCED MOTION IT DOES NOT FALL. It becomes a small static line
 *     naming who sent what, which is the information the animation was carrying.
 *     "No animation" would delete the message along with the movement.
 */
export function EmojiRain({
  bursts,
  onDone,
}: {
  bursts: EmojiBurstDto[];
  onDone: () => void;
}) {
  const reduced = usePrefersReducedMotion();
  const [visible, setVisible] = useState(true);

  /**
   * Each emoji gets a lane, a delay and a drift, derived from its id rather than
   * from `Math.random()` — so a re-render during the fall does not teleport
   * everything to new positions.
   */
  const drops = useMemo(
    () =>
      bursts.flatMap((burst, index) => {
        // One throw becomes several falling copies; a single emoji does not read
        // as rain. Six is enough to look deliberate and few enough to stay cheap.
        const COPIES = 6;
        return Array.from({ length: COPIES }, (_, copy) => {
          const seed = hash(`${burst.id}:${copy}`);
          return {
            key: `${burst.id}-${copy}`,
            emoji: burst.emoji,
            left: (seed % 92) + 4,
            delayMs: ((seed >> 7) % 900) + index * 120,
            durationMs: 2600 + ((seed >> 3) % 1200),
            size: 22 + ((seed >> 11) % 18),
            drift: ((seed >> 5) % 40) - 20,
          };
        });
      }),
    [bursts],
  );

  const senders = useMemo(
    () => [...new Set(bursts.map((b) => b.from.displayName))].join('، '),
    [bursts],
  );

  useEffect(() => {
    if (bursts.length === 0) return;
    // Long enough for the slowest drop plus its delay, then the queue is done.
    const timer = setTimeout(() => {
      setVisible(false);
      onDone();
    }, reduced ? 4000 : 4600);
    return () => clearTimeout(timer);
  }, [bursts, reduced, onDone]);

  if (!visible || bursts.length === 0 || typeof document === 'undefined') return null;

  if (reduced) {
    return createPortal(
      <div
        role="status"
        className="pointer-events-none fixed inset-x-0 bottom-24 z-70 flex justify-center px-4"
      >
        <p className="rounded-pill bg-ink px-4 py-2 text-md font-medium text-bg shadow-toast">
          {bursts.map((b) => b.emoji).join(' ')} — {senders}
        </p>
      </div>,
      document.body,
    );
  }

  return createPortal(
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-70 overflow-hidden">
      {drops.map((drop) => (
        <span
          key={drop.key}
          className="emoji-drop absolute select-none"
          style={{
            insetInlineStart: `${drop.left}%`,
            fontSize: drop.size,
            animationDelay: `${drop.delayMs}ms`,
            animationDuration: `${drop.durationMs}ms`,
            // Read by the keyframes, so each drop drifts differently on the way
            // down instead of falling in a perfectly straight column.
            ['--drift' as string]: `${drop.drift}px`,
          }}
        >
          {drop.emoji}
        </span>
      ))}
    </div>,
    document.body,
  );
}

/** FNV-1a, the same hash the avatars and tag tints use. */
function hash(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}
