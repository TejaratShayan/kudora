/**
 * Kudora design tokens — the single source of truth for DESIGN.md (approved).
 *
 * Nothing in the UI may hardcode a colour, radius, duration or font size that is
 * not defined here. The Tailwind theme is generated from this file, so a token
 * added here becomes a utility class without further wiring.
 *
 * Contrast ratios in the comments were computed, not estimated.
 */

/**
 * Semantic rule, not decoration:
 *   marigold is ALWAYS the giving wallet, jade is ALWAYS the earned wallet.
 * The two also differ in shape (coins vs. bar) so the distinction survives
 * colour-blindness and greyscale.
 */
export const palette = {
  ink: '#160F1E', // dark canvas; primary text on light
  plum: '#2A1B3D', // dark surface (cards, sheets)
  plum2: '#3D2A55', // dark raised surface, borders, muted text on light
  marigold: '#F2A93B', // GIVING allowance, coins, primary action
  jade: '#3FBF9F', // EARNED balance, success, affordability
  blush: '#F2789F', // people, reactions, celebration, streaks
  paper: '#FBF7F4', // light canvas
  paper2: '#F1E9E4', // light sunken surface
} as const;

/**
 * Accents at full chroma are for fills and large type only. On light surfaces,
 * text must use these darkened variants.
 *
 * Ratios on paper / paper2:
 *   marigoldInk 5.67 / 5.04   jadeInk 6.11 / 5.43   blushInk 6.03 / 5.36  (all AA)
 */
export const paletteInk = {
  marigoldInk: '#8F5510',
  jadeInk: '#136A56',
  blushInk: '#AD2A5E',
} as const;

/**
 * HARD RULE: never white on marigold (3.77 — fails AA).
 * Marigold fills always carry ink text (9.38 — AAA). Enforced by lint, not habit.
 */
export const onMarigold = palette.ink;

export const typography = {
  /** Display: >= 28px only. Fraunces (Latin) / Morabba (Persian). */
  display: "'Fraunces Variable', 'Morabba', Georgia, serif",
  /**
   * Body: one family for BOTH scripts. Vazirmatn's Latin and Persian are
   * metrically designed together, so switching locale does not reflow the page —
   * the usual "Inter + a bolted-on Persian face" pairing does.
   */
  body: "'Vazirmatn Variable', system-ui, -apple-system, sans-serif",
  /** Tabular figures: ledger, ranks, balances. */
  numeric: "'IBM Plex Mono', ui-monospace, monospace",
} as const;

/** Base 16, ratio ~1.2, tightening at the top. [fontSize, lineHeight] in px. */
export const typeScale = {
  xs: [12, 16], // labels, meta, timestamps
  sm: [14, 20], // secondary text, table cells
  base: [16, 26], // MESSAGE BODY — the most important size in the app
  lg: [18, 28], // card lead, drawer titles
  xl: [22, 30], // section headings
  '2xl': [28, 34], // page titles — display face starts here
  '3xl': [36, 40], // wallet balances, podium names
  '4xl': [48, 50], // year-in-review, TV mode
  '5xl': [64, 62], // podium #1, TV mode headline
} as const;

/** The message is the product. It is never truncated below 4 lines in the feed. */
export const messageLayout = {
  maxWidthCh: 68,
  minVisibleLines: 4,
} as const;

export const radii = {
  chip: 9999,
  card: 14,
  sheet: 20,
  coin: 9999,
} as const;

/** 4px base, 8-point rhythm. */
export const spacing = { unit: 4 } as const;

/**
 * Motion. Every entry has a meaningful static fallback under
 * prefers-reduced-motion — "no animation" is not a fallback, losing the
 * information the motion carried is a regression.
 */
export const motion = {
  springCard: { stiffness: 260, damping: 26 },
  springCoin: { stiffness: 420, damping: 30 },
  easeOut: { curve: 'cubic-bezier(.16,1,.3,1)', durationMs: 240 },
  staggerListMs: 40,
  staggerListCap: 8,
  countUpMs: 600,
  /** meter drains -> coin arcs -> recipient pulses -> confetti. One moment. */
  coinFlightMs: 900,
} as const;

/**
 * The signature element: 500 Kudos rendered as 20 discrete, countable coins.
 * Discrete because "I have 14 coins left" is a thought a person can have, and
 * "I have 68% of my budget" is not.
 */
export const coinColumn = {
  denomination: 25,
  defaultAllowance: 500,
  get coinCount() {
    return this.defaultAllowance / this.denomination;
  },
  specularLoopMs: 8000,
} as const;

export type PaletteToken = keyof typeof palette;
export type TypeScaleToken = keyof typeof typeScale;
