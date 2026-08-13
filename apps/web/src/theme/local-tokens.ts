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
  darkPalette,
  darkTagPalette, palette, tagPalette, avatarTints }
/*
 * From the SOURCE, like generate-theme.ts and for the same reason: this file is
 * an input to the theme generator, and the package name resolves to compiled
 * output under Node. Importing it that way makes the generated stylesheet
 * depend on whether the shared package happened to be rebuilt first — which is
 * how the focus ring shipped in the previous accent colour while every other
 * token had already changed.
 */
  from '../../../../packages/shared/src/index.js';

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
  /**
   * The sunken groove behind a segmented control.
   *
   * Its own token because it must sit BELOW whatever it is placed on, and the
   * sidebar is already `surfaceAlt`. Pointing it at `surfaceAlt` — which is what
   * a hasty tokenisation did — makes the track exactly the colour of the panel
   * around it, so the control loses its groove and the segments read as three
   * loose buttons.
   */
  sunken: '#e7e0d6',
} as const;

/**
 * The same semantics for the dark scheme.
 *
 * These were the actual reason dark mode "did not affect everything". The
 * palette switched cleanly; this layer did not exist, so every scrim, skeleton,
 * disabled control and placeholder block stayed light — and a disabled button
 * rendering in near-white on a dark page is the most visible version of that,
 * because it looks like the primary action rather than an inert one.
 */
export const darkSemantic = {
  /**
   * Heavier than the light scrim. Dimming a dark page needs more, not less: a
   * 34% wash over a dark ground is barely a change, and the modal stops reading
   * as being in front of anything.
   */
  scrim: 'rgba(0, 0, 0, 0.62)',
  skeleton: darkPalette.surfaceAlt,
  /** The sweep, lighter than its track — inverted from the light theme. */
  skeletonSheen: '#232932',
  disabled: '#1c2128',
  placeholder: '#1a1f26',
  /** Below `surfaceAlt` in the dark scheme, for the same reason. */
  sunken: '#0d1014',
} as const;

/**
 * Shadows for the dark scheme.
 *
 * Every light shadow is a wash of the ink colour at 4–22%. On a dark ground
 * that is invisible: the shadow is lighter than what it falls on. Dark UIs
 * separate surfaces by making the shadow BLACK and larger, so these are
 * rebuilt rather than re-tinted.
 */
export const darkShadow = {
  card: '0 1px 2px rgba(0, 0, 0, 0.5)',
  lift: '0 8px 22px rgba(0, 0, 0, 0.55)',
  nav: '0 1px 2px rgba(0, 0, 0, 0.45)',
  frame: '0 10px 34px rgba(0, 0, 0, 0.6)',
  sheet: '0 16px 48px rgba(0, 0, 0, 0.68)',
  toast: '0 8px 26px rgba(0, 0, 0, 0.7)',
} as const;

/**
 * The focus ring, dark.
 *
 * The light ring is built from `palette.accent`, resolved at BUILD time — so
 * without this the ring kept the light brand green and its pale glow, on every
 * control, in dark mode. The dark ring uses `accentStrong`, which is the green
 * that reads against a dark ground, and a glow with enough alpha to be seen
 * against one.
 */
export const darkFocusRing = {
  color: darkPalette.accentStrong,
  glow: '0 0 0 3px rgba(79, 211, 159, 0.24)',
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
