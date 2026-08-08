/**
 * Coin Column geometry.
 *
 * Kept as pure data + pure functions, separate from the component, because the
 * arithmetic here is the actual design decision — a 500ᵏ allowance is TWENTY
 * COINS OF 25ᵏ, not a percentage — and it is worth being able to test it
 * without a DOM.
 */

export type CoinScale = 'ambient' | 'interactive' | 'profile';

export interface ScaleSpec {
  /** Column width in px. DESIGN.md §3 names 40 / 120 for two of the three. */
  width: number;
  /** Height of one edge-on coin in the stack. */
  coinHeight: number;
  /** Vertical distance between coin centres. Less than coinHeight, so they overlap. */
  pitch: number;
  /** Height reserved above the stack for the held cluster. */
  heldZone: number;
  /** Gap between the held cluster and the top of the stack. */
  gap: number;
  /** Diameter of a face-on (held) coin. */
  discSize: number;
  /** Max held coins drawn individually before collapsing to "+N". */
  maxHeldShown: number;
}

export const SCALES: Record<CoinScale, ScaleSpec> = {
  /** Sidebar. Glanceable, never interactive, never the focus of the screen. */
  ambient: {
    width: 40,
    coinHeight: 9,
    pitch: 6.5,
    heldZone: 0,
    gap: 0,
    discSize: 14,
    maxHeldShown: 0,
  },
  /** Composer. You physically pick coins up here. */
  interactive: {
    width: 120,
    coinHeight: 16,
    pitch: 11,
    heldZone: 44,
    gap: 14,
    discSize: 26,
    maxHeldShown: 8,
  },
  /** Profile wallet header, wrapped in the period ring. */
  profile: {
    width: 64,
    coinHeight: 12,
    pitch: 8.5,
    heldZone: 0,
    gap: 0,
    discSize: 18,
    maxHeldShown: 0,
  },
};

export interface CoinLayout {
  spec: ScaleSpec;
  /** Total slots: the FULL allowance, always drawn, so spending is visible. */
  slots: number;
  /** Whole coins still in the stack (held coins have already left it). */
  stackedWhole: number;
  /** 0..1 — the part-coin at the top of the stack, if the balance is not a multiple. */
  stackedFraction: number;
  /** Whole coins currently lifted into the held cluster. */
  heldWhole: number;
  heldFraction: number;
  /** Slots already given away this period; drawn as empty rings above the stack. */
  spentSlots: number;
  /** Pixel height of the whole element. */
  height: number;
  /** y of the top edge of slot `i`, where i=0 is the BOTTOM coin. */
  slotY: (i: number) => number;
  /** y of the top of the stack, i.e. where a coin detaches from. */
  detachY: number;
}

export interface CoinLayoutInput {
  scale: CoinScale;
  /** Allowance for the period. */
  total: number;
  /** Giving balance, including anything currently held. */
  remaining: number;
  /** Amount picked up but not yet sent. Must be <= remaining. */
  held: number;
  denomination: number;
}

/**
 * The one piece of arithmetic the whole signature element rests on.
 *
 * Rounding rule: coins are drawn by TRUNCATION plus an explicit part-coin, not
 * by rounding. If you have 340ᵏ you have 13 whole coins and most of a
 * fourteenth — showing 14 whole coins would let you believe you can send 350ᵏ,
 * and showing 13 would hide 15ᵏ you actually own.
 */
export function computeLayout({
  scale,
  total,
  remaining,
  held,
  denomination,
}: CoinLayoutInput): CoinLayout {
  const spec = SCALES[scale];
  const denom = denomination > 0 ? denomination : 25;

  const slots = Math.max(1, Math.ceil(total / denom));
  const clampedHeld = Math.max(0, Math.min(held, remaining));
  const inStack = Math.max(0, remaining - clampedHeld);

  const stackedWhole = Math.floor(inStack / denom);
  const stackedFraction = (inStack % denom) / denom;
  const heldWhole = Math.floor(clampedHeld / denom);
  const heldFraction = (clampedHeld % denom) / denom;

  const stackTop = spec.heldZone + spec.gap;
  const height = stackTop + spec.pitch * (slots - 1) + spec.coinHeight;

  // Slot 0 is the bottom coin; slot `slots - 1` is the top of the column.
  const slotY = (i: number): number => stackTop + (slots - 1 - i) * spec.pitch;

  const occupied = stackedWhole + (stackedFraction > 0 ? 1 : 0);

  return {
    spec,
    slots,
    stackedWhole,
    stackedFraction,
    heldWhole,
    heldFraction,
    spentSlots: Math.max(0, slots - Math.ceil(remaining / denom)),
    height,
    slotY,
    detachY: slotY(Math.max(0, occupied - 1)),
  };
}

/**
 * "I have 14 coins left" — the sentence the whole element exists to make
 * possible. Rounds UP so a part-coin is still a coin you can see and count.
 */
export function coinsLeft(remaining: number, denomination: number): number {
  return Math.ceil(remaining / Math.max(1, denomination));
}

/** Positions in the held cluster: a shallow fan, not a second column. */
export function heldClusterOffsets(
  count: number,
  spec: ScaleSpec,
): Array<{ x: number; y: number; rotate: number }> {
  const perRow = Math.max(1, Math.floor(spec.width / (spec.discSize * 0.72)));
  return Array.from({ length: count }, (_, i) => {
    const row = Math.floor(i / perRow);
    const col = i % perRow;
    return {
      x: col * spec.discSize * 0.72,
      y: -row * spec.discSize * 0.55,
      // Alternating tilt reads as "loose coins in a hand" rather than a grid.
      rotate: (i % 2 === 0 ? -1 : 1) * (3 + (i % 3)),
    };
  });
}
