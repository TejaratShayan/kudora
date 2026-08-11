/**
 * WEB-ONLY tokens — the values the design needs that are not hue.
 *
 * The handoff's colour table is already semantic (`surface`, `line-input`,
 * `warn-soft`), so it is emitted straight out of `@kudora/shared` as
 * `--color-*` and there is no second naming layer to keep in sync. What lives
 * here is everything that is NOT a flat colour: shadows, the focus ring, the
 * scrim, the skeleton, and the two colour SETS (tags, avatar tints) that are
 * indexed at runtime rather than named at author time.
 *
 * Consumed only by `scripts/generate-theme.ts`, which emits
 * `src/styles/theme.generated.css`. Never import this at runtime — use the
 * Tailwind utilities / CSS variables instead.
 */

import {
  darkAvatarTints,
  darkTagPalette, palette, tagPalette, avatarTints } from '@kudora/shared';

/**
 * Shadows.
 *
 * This is a paper design: depth comes from a hairline and from spacing, and the
 * shadows below are the small amount left over that says "this sheet is above
 * that page". Every one is a copy of the handoff's literal.
 *
 * THIS IS THE ONE PLACE PALETTE VALUES ARE COPIED rather than referenced — a
 * box-shadow list is parsed once and each layer needs its own alpha, which
 * `color-mix()` on a `--color-*` cannot express. They must therefore be
 * re-derived by hand on any repalette. Current derivation: ink #1f1c19 →
 * rgb(31, 28, 25).
 */
export const shadow = {
  /** Resting card. Barely there — the border is doing the work. */
  card: '0 1px 2px rgba(31, 28, 25, 0.04)',
  /** Wall card hover. */
  lift: '0 6px 18px rgba(31, 28, 25, 0.07)',
  /** The active nav row and the active segment of a segmented control. */
  nav: '0 1px 2px rgba(31, 28, 25, 0.06)',
  /** The app frame itself, floating on the desk. */
  frame: '0 8px 30px rgba(31, 28, 25, 0.09)',
  /** Modals and drawers — the only surfaces that genuinely float. */
  sheet: '0 12px 40px rgba(31, 28, 25, 0.14)',
  /** The toast, which must read over anything. */
  toast: '0 6px 20px rgba(31, 28, 25, 0.22)',
} as const;

/**
 * Focus ring, verbatim from the handoff: the border goes accent and a 3px
 * accent glow sits outside it.
 *
 * The glow alone would not satisfy WCAG 1.4.11 — at 12% alpha it is nowhere
 * near 3:1 against the surface. The BORDER change is the compliant part
 * (accent on white is 4.6:1); the glow is what makes it visible at a glance.
 * Both, or neither.
 */
export const focusRing = {
  color: palette.accent,
  glow: '0 0 0 3px rgba(47, 143, 107, 0.12)',
} as const;

/**
 * Semantics that are not hue, plus the two "material" surfaces.
 *
 * One scheme. The handoff specifies a single light design and states that
 * colours are final; there is no dark palette in it, so there is no dark scheme
 * here to invent. `color-scheme: light` is declared explicitly so form controls
 * and scrollbars do not go dark under an OS preference the page cannot honour.
 */
export const semantic = {
  /** Modal and drawer scrim. */
  scrim: 'rgba(31, 28, 25, 0.34)',
  skeleton: palette.surfaceAlt,
  skeletonSheen: '#fbf9f6',
  /** Disabled control fill — flat, and deliberately not a greyed accent. */
  disabled: '#f6f2ec',
  /** The tinted block standing in for photography that has not been shot yet. */
  placeholder: '#f3ece2',
} as const;

/**
 * Tag colours, emitted as an indexed set as well as by name.
 *
 * A tag's colour belongs to the TAG, not to the component drawing it — the
 * same pair paints a pill on the wall, an uppercase label on a board card and a
 * chip in the give flow. Emitting them as CSS variables means the runtime looks
 * a tag up by slug and never carries a hex through props.
 */
export const tagVars = (dark = false): string[] =>
  Object.entries(dark ? darkTagPalette : tagPalette).flatMap(([slug, { bg, fg }]) => [
    `  --k-tag-${slug}-bg: ${bg};`,
    `  --k-tag-${slug}-fg: ${fg};`,
  ]);

/**
 * Avatar tints. Initials on a tinted circle is the intended fallback, not a
 * placeholder for one — only a minority of the directory has a photo — so these
 * need real variety. A person is hashed to one index and keeps it everywhere.
 */
export const avatarVars = (dark = false): string[] =>
  (dark ? darkAvatarTints : avatarTints).flatMap(({ bg, fg }, i) => [
    `  --k-avatar-${i}-bg: ${bg};`,
    `  --k-avatar-${i}-fg: ${fg};`,
  ]);

/** Sanity: the generator refuses to emit if the palette import ever goes missing. */
export const paletteKeyCount = Object.keys(palette).length;
