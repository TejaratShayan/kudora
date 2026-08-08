/**
 * Enforcement of the palette's one hard accessibility rule.
 *
 * DESIGN.md §1: "never put white on marigold" — white on marigold measures 3.77
 * and fails AA; ink on marigold measures 9.38 and is AAA. The plan says this
 * must be a lint rule rather than a guideline, because it is the single most
 * likely regression in this palette.
 *
 * It is enforced three ways here, deliberately overlapping:
 *
 *   1. TYPE LEVEL — a marigold fill is only expressible as `MARIGOLD_FILL`,
 *      whose type is a literal that already contains `text-on-marigold`. A
 *      component cannot say "background marigold" and choose its own text
 *      colour, because there is no API for the background on its own.
 *   2. TOKEN LEVEL — `--color-on-marigold` resolves to `--color-ink`, so even a
 *      hand-written `text-on-marigold` cannot be white.
 *   3. TEST LEVEL — `src/theme/marigold.test.ts` greps the source tree for a
 *      marigold background co-occurring with a light text utility and fails the
 *      build. That is the backstop for anyone who writes the class by hand.
 */

/** The ONLY permitted way to fill a surface with marigold. */
export const MARIGOLD_FILL = 'bg-marigold text-on-marigold' as const;

/** Hover/active states of the same fill, keeping the text colour attached. */
export const MARIGOLD_FILL_INTERACTIVE =
  'bg-marigold text-on-marigold hover:bg-marigold/90 active:bg-marigold' as const;

/**
 * Jade has no such restriction as a fill (jade on ink is 8.17), but the earned
 * wallet is a BAR and never a coin, so this exists mostly to keep the two
 * wallets' styling side by side and impossible to mix up while editing.
 */
export const JADE_FILL = 'bg-jade text-ink' as const;

export type MarigoldFill = typeof MARIGOLD_FILL | typeof MARIGOLD_FILL_INTERACTIVE;

/** Text utilities that must never appear on a marigold fill. See the test. */
export const FORBIDDEN_ON_MARIGOLD = [
  'text-white',
  'text-paper',
  'text-paper-2',
  'text-canvas',
  'text-surface',
] as const;
