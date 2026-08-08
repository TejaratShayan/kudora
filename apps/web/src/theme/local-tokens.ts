/**
 * WEB-ONLY tokens — the small set of values DESIGN.md specifies that
 * `packages/shared/src/design-tokens.ts` does not yet carry.
 *
 * These live here (not in @kudora/shared) purely because of the parallel-agent
 * ownership boundary: `packages/**` is not mine to edit during this milestone.
 * Every one of them is a candidate to be promoted into the shared token file
 * afterwards — see the report. Nothing here invents a new hue: each value is
 * either a literal from DESIGN.md prose or a derivation of a shared palette
 * token expressed as `color-mix`, so the shared file stays the source of truth
 * for hue.
 *
 * Consumed only by `scripts/generate-theme.mjs`, which emits
 * `src/styles/theme.generated.css`. Never import this at runtime — use the
 * Tailwind utilities / CSS variables instead.
 */

import { palette } from '@kudora/shared';

/**
 * DESIGN.md §1: light mode has *white* cards on a `paper` canvas. White is the
 * only non-palette literal in the design and it is deliberate — a tinted card
 * on tinted paper loses the elevation read.
 */
export const surfaceLight = '#FFFFFF';

/**
 * DESIGN.md §1: "dark mode has NO shadows at all — elevation comes from a 1px
 * rgba(255,255,255,0.06) top inner border". Verbatim from the approved plan.
 */
export const darkElevationBorder = 'rgba(255, 255, 255, 0.06)';

/** Warm plum-tinted shadows, light mode only. Tint comes from ink/plum. */
export const shadowLight = {
  /** Resting card. */
  card: '0 1px 2px rgba(22, 15, 30, 0.05), 0 6px 20px -6px rgba(42, 27, 61, 0.14)',
  /** Hover lift (spring.card). */
  lift: '0 2px 4px rgba(22, 15, 30, 0.06), 0 16px 32px -12px rgba(42, 27, 61, 0.22)',
  /** Modals and drawers. */
  sheet: '0 8px 16px rgba(22, 15, 30, 0.08), 0 40px 80px -24px rgba(42, 27, 61, 0.34)',
} as const;

/** Modal scrim. Plum-tinted rather than neutral black, per §1. */
export const scrim = {
  light: 'rgba(22, 15, 30, 0.44)',
  dark: 'rgba(11, 7, 15, 0.68)',
} as const;

/**
 * Semantic surface layer. Every entry is a `color-mix` of shared palette tokens
 * or one of the literals above, so hue ownership stays in @kudora/shared.
 *
 * `light` / `dark` are two *designed* schemes, not inverses of one another
 * (§1: "dark mode is designed, not inverted").
 */
export const semantic = {
  light: {
    canvas: 'var(--color-paper)',
    surface: surfaceLight,
    sunken: 'var(--color-paper-2)',
    /** Hairlines: paper-2 pushed toward plum so it survives on white too. */
    border: 'color-mix(in oklab, var(--color-paper-2) 62%, var(--color-plum-2))',
    borderStrong: 'color-mix(in oklab, var(--color-paper-2) 30%, var(--color-plum-2))',
    text: 'var(--color-ink)',
    /** 11.87 on paper — AAA. */
    textMuted: 'var(--color-plum-2)',
    textFaint: 'color-mix(in oklab, var(--color-plum-2) 72%, var(--color-paper))',
    /** Accents as TEXT on light surfaces must be the *-ink variants (§1). */
    giving: 'var(--color-marigold-ink)',
    earned: 'var(--color-jade-ink)',
    people: 'var(--color-blush-ink)',
    /** Accents as FILLS stay full chroma in both schemes. */
    givingFill: 'var(--color-marigold)',
    earnedFill: 'var(--color-jade)',
    peopleFill: 'var(--color-blush)',
    /** Focus ring must clear 3:1 against the CANVAS the offset gap reveals. */
    focus: 'var(--color-plum-2)',
    scrim: scrim.light,
    skeleton: 'var(--color-paper-2)',
    skeletonSheen: 'color-mix(in oklab, var(--color-paper-2) 55%, white)',
    coinRim: 'color-mix(in oklab, var(--color-marigold) 72%, var(--color-marigold-ink))',
    coinFace: 'var(--color-marigold)',
    coinFaceLow: 'color-mix(in oklab, var(--color-marigold) 84%, var(--color-marigold-ink))',
    /** Spent slot: the coin that already left you. */
    coinEmpty: 'color-mix(in oklab, var(--color-paper-2) 74%, var(--color-plum-2))',
    elevationBorder: 'transparent',
    shadowCard: shadowLight.card,
    shadowLift: shadowLight.lift,
    shadowSheet: shadowLight.sheet,
  },
  dark: {
    canvas: 'var(--color-ink)',
    surface: 'var(--color-plum)',
    sunken: 'color-mix(in oklab, var(--color-ink) 70%, var(--color-plum))',
    border: 'color-mix(in oklab, var(--color-plum-2) 76%, var(--color-ink))',
    borderStrong: 'var(--color-plum-2)',
    text: 'var(--color-paper)',
    /** 14.90 paper-on-plum, so muted still needs body; paper mixed toward plum-2. */
    textMuted: 'color-mix(in oklab, var(--color-paper) 68%, var(--color-plum-2))',
    textFaint: 'color-mix(in oklab, var(--color-paper) 46%, var(--color-plum-2))',
    /** §1: in dark mode accents "run at full chroma because they finally have the ground for it". */
    giving: 'var(--color-marigold)',
    earned: 'var(--color-jade)',
    people: 'var(--color-blush)',
    givingFill: 'var(--color-marigold)',
    earnedFill: 'var(--color-jade)',
    peopleFill: 'var(--color-blush)',
    focus: 'var(--color-marigold)',
    scrim: scrim.dark,
    skeleton: 'color-mix(in oklab, var(--color-plum) 82%, var(--color-paper))',
    skeletonSheen: 'color-mix(in oklab, var(--color-plum) 68%, var(--color-paper))',
    coinRim: 'color-mix(in oklab, var(--color-marigold) 62%, var(--color-paper))',
    coinFace: 'var(--color-marigold)',
    coinFaceLow: 'color-mix(in oklab, var(--color-marigold) 78%, var(--color-ink))',
    coinEmpty: 'color-mix(in oklab, var(--color-plum) 64%, var(--color-plum-2))',
    /** No shadows in dark mode. Elevation is this 1px inner top border, only. */
    elevationBorder: darkElevationBorder,
    shadowCard: 'none',
    shadowLift: 'none',
    shadowSheet: 'none',
  },
} as const satisfies Record<'light' | 'dark', Record<string, string>>;

/**
 * Avatar hues. Only 11% of the real directory has a photo, so generated
 * initials avatars are the NORMAL case (schema comment on `User.avatarUrl`) and
 * they need real variety — but not marigold or jade variety, because those two
 * hues are load-bearing wallet semantics (§1). Everything below is built from
 * `blush-ink`, `jade-ink`, `plum`, `plum-2` and `ink`: all dark enough to carry
 * `paper` text at AA or better, none of them readable as "a wallet".
 */
export const avatarHues = [
  'var(--color-plum-2)',
  'var(--color-blush-ink)',
  'color-mix(in oklab, var(--color-blush-ink) 60%, var(--color-plum-2))',
  'var(--color-jade-ink)',
  'color-mix(in oklab, var(--color-jade-ink) 58%, var(--color-plum-2))',
  'color-mix(in oklab, var(--color-plum) 70%, var(--color-blush-ink))',
  'color-mix(in oklab, var(--color-plum-2) 62%, var(--color-ink))',
  'color-mix(in oklab, var(--color-jade-ink) 55%, var(--color-blush-ink))',
] as const;

/** Extra motion durations DESIGN.md names in prose but the shared file does not. */
export const extraMotion = {
  /** §3.4 overdraft: "a short damped shake". */
  overdraftShakeMs: 320,
  /** §5 reduced-motion feed insert: 1s marigold left-border marker. */
  insertMarkerMs: 1000,
  /** §3.5 period close: remaining coins dissolve upward and fade. */
  dissolveMs: 1400,
} as const;

/** Sanity: the generator refuses to emit if the palette import ever goes missing. */
export const paletteKeyCount = Object.keys(palette).length;
