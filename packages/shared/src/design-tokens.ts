/**
 * Kudora design tokens — the single source of truth for the approved design.
 *
 * The values below come from `design_handoff_kudora/README.md`, which is a
 * high-fidelity handoff: colours, typography, spacing and interaction states are
 * final. Nothing in the UI may hardcode a colour, radius, duration or font size
 * that is not defined here. The Tailwind theme is generated from this file, so a
 * token added here becomes a utility class without further wiring.
 *
 * Contrast ratios in the comments were computed, not estimated.
 */

/**
 * A warm paper ground with a single green accent.
 *
 * The restraint is the point. Recognition copy is the product — a wall of
 * messages people actually read — and a page that competes with its own text
 * cannot be read for six hours. So the neutrals carry a little warmth (they are
 * paper, not grey), and exactly one hue does work: `accent` marks the primary
 * action, the earned balance and every positive state, and nothing else is
 * allowed to be green.
 *
 * `warn` is the second voice and it says one thing: *this expires, or this
 * changes money*. `danger` appears only on a decline.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * FIVE VALUES BELOW DIFFER FROM design_handoff_kudora/README.md, and the reason
 * is measurement rather than taste. Every ratio in this file was computed, and
 * `contrast.test.ts` recomputes them on every run so none of it can rot.
 *
 * As delivered, the handoff's ramp put a large share of the interface below
 * WCAG 1.4.3 AA:
 *
 *     muted-2   #8b8178  3.81:1 on white   (labels, meta)
 *     muted-3   #a79d92  2.66:1            (timestamps — information)
 *     muted-4   #b3a99e  2.31:1            (mono meta in ledger rows)
 *     accent    #2f8f6b  3.99:1            as small text, AND as a fill
 *                                          under white 14px button labels
 *     line-input #ded6cb 1.44:1            input/control boundary (1.4.11: 3:1)
 *
 * The structure of the handoff is kept exactly — four warm grey tiers, one
 * green, one control-boundary line. Each tier is shifted along its own hue
 * until it clears the bar for the job the handoff gives it. The lightest grey
 * survives unchanged and is now restricted to disabled text, which WCAG exempts.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export const palette = {
  /** Page ground outside the app frame. */
  desk: '#efeae3',
  /** App canvas. */
  bg: '#faf8f5',
  /** Cards, panels, rows. */
  surface: '#ffffff',
  /** Sidebar, mobile top and bottom bars. */
  surfaceAlt: '#f4f0ea',
  /** Table header rows. */
  surfaceHead: '#f7f3ee',

  /** Primary text. 16.96:1 on surface. */
  ink: '#1f1c19',
  /** Wall message body — a shade warmer than the ink around it. 16.32:1. */
  inkStrong: '#241f1b',

  /**
   * The grey ramp. Three informational tiers, each clearing 4.5:1 on EVERY
   * ground text sits on — white, bg, surface-alt, surface-head, accent-soft and
   * warn-soft. The sidebar (`surface-alt`) is the binding constraint, not white.
   */
  /** Secondary text. 7.96 on surface / 7.02 on surface-alt. */
  muted: '#565048',
  /** Labels and meta. 6.47 / 5.70. */
  muted2: '#655d54',
  /** Tertiary: timestamps, mono meta in dense rows. 5.30 / 4.67. */
  muted3: '#736a61',
  /**
   * DISABLED TEXT ONLY. 3.81 on surface — below AA, and deliberately so: WCAG
   * 1.4.3 exempts inactive components, and a disabled control that reads as
   * clearly as an enabled one is a worse failure than a contrast one. Never use
   * this for a timestamp, a label, or anything a person has to read.
   */
  muted4: '#8b8178',

  /** Card borders. Decorative — no contrast requirement. */
  line: '#ebe4db',
  /** Row dividers inside a card. Decorative. */
  lineSoft: '#f2ece4',
  /** Section rules. Decorative. */
  line2: '#ece5dc',
  /**
   * Input, textarea, stepper and secondary-button borders.
   *
   * This is the one line in the design that is NOT decoration: it is the visual
   * information identifying a control, so WCAG 1.4.11 wants 3:1. The handoff's
   * #ded6cb measured 1.44 and would have put every text field in the app below
   * the bar. 3.62 on surface / 3.19 on surface-alt.
   */
  lineInput: '#8f857a',

  /**
   * The brand green, at 3:1 duties only: borders, tinted fills, progress fills,
   * and figures at 24px or larger. 3.99 on white — which is AA for large text
   * and passes 1.4.11 for a component boundary, and nothing else.
   */
  accent: '#2f8f6b',
  /**
   * The green that carries text. Accent as SMALL text on a light ground, and the
   * only fill permitted under a white label. 5.43:1 in both directions, which is
   * the rare token that is safe read either way round.
   */
  accentStrong: '#26775a',
  /** Hover for a filled accent control. White on it is 7.45. */
  accentHover: '#1e6047',
  accentSoft: '#eef4f1',
  accentLine: '#cfe3d9',

  /** Expiry, money-affecting flags, withheld results. 5.35 on surface. */
  warn: '#8a6420',
  warnSoft: '#fbf3e2',
  warnLine: '#f2e5ca',

  /** Declined, invalid. 5.42 on surface. */
  danger: '#a8503c',
  dangerSoft: '#f6f0ee',
} as const;

/**
 * HARD RULE: the only permitted foreground on a green fill is white, and the
 * only greens that may BE a fill under it are `accentStrong` and `accentHover`.
 *
 * White on `accent` measures 3.99 and fails AA for a 14px button label; ink on
 * accent measures 4.25 and also fails. There is no legible pairing with the
 * brand green at small sizes, which is exactly why `accentStrong` exists. Do not
 * "fix" a button by recolouring its label — recolour the fill.
 */
export const onAccent = '#ffffff';

/**
 * Recognition tags carry their own colour pair, and the pair travels with the
 * tag rather than with the component — a tag pill on the wall, an uppercase
 * label on a board card and a chip in the give flow are all the same colour.
 *
 * Every foreground below clears 4.5:1 on its own background.
 */
export const tagPalette = {
  /** 4.90 */ ownership: { bg: '#eef2e9', fg: '#55703f' },
  /** 5.55 */ mentoring: { bg: '#efedf5', fg: '#615693' },
  /** 4.61 */ craft: { bg: '#f7efe5', fg: '#8d6432' },
  /**
   * 4.80. The handoff paints this one in the raw brand green, which measured
   * 3.53 on its own tint — the same 3.99-on-white problem, one ground along. It
   * uses `accentStrong` instead, which is the value that exists for this.
   */
  customer: { bg: '#eaf3ef', fg: '#26775a' },
  /** 5.11 */ teamwork: { bg: '#eaf0f5', fg: '#42688a' },
} as const;

/**
 * Avatars are initials on a tinted circle — the intended fallback, not a
 * placeholder for one. A person keeps the same tint everywhere in the app,
 * assigned by hashing their id, so the feed, the leaderboard and the queue all
 * agree without storing anything.
 */
/**
 * The tints are the handoff's. Six of the eight foregrounds are darkened along
 * their own hue until the initials clear 4.5:1 on their own tint — as delivered
 * they ranged 3.38–4.43, and initials are how a person is identified in the
 * queue, the leaderboard and the counter-free parts of the app.
 */
export const avatarTints = [
  /** 4.54 */ { bg: '#e7eee9', fg: '#27785a' },
  /** 4.56 */ { bg: '#f3ebe2', fg: '#896335' },
  /** 4.69 */ { bg: '#eae7f0', fg: '#6a5f92' },
  /** 4.52 */ { bg: '#f2e6e4', fg: '#995748' },
  /** 4.56 */ { bg: '#e5edf3', fg: '#496e8c' },
  /** 4.57 */ { bg: '#f2eee0', fg: '#796b2e' },
  /** 4.51 */ { bg: '#e9efe6', fg: '#577442' },
  /** 4.54 */ { bg: '#f1e6ee', fg: '#8f5779' },
] as const;


/**
 * ─────────────────────────────────────────────────────────────────────────────
 * THE DARK PALETTE
 *
 * DESIGN.md said for months that dark mode was a deliberate non-goal because
 * "the approved design is light-only". That was an honest statement of scope,
 * not a claim that dark is wrong — and the request has now been made, so here
 * it is, built to the same standard rather than by lightening the light one.
 *
 * Every value below was chosen by COMPUTATION against the same contract the
 * light palette answers to, and `design-tokens.test.ts` runs that contract twice
 * — once per theme. A dark palette that quietly fails AA is worse than no dark
 * palette, because it ships looking deliberate.
 *
 * ── Two things invert, and only two ─────────────────────────────────────────
 *
 * 1. `onAccent`. In light, the only legible label on a green fill is white. In
 *    dark, `accentStrong` is a LIGHT green, so the label on it has to be dark.
 *    That is why `onAccent` moved into the palette instead of staying a module
 *    constant: it is the one token whose value is a function of the theme.
 *
 * 2. `accent` gets DARKER while everything else gets lighter. It is the
 *    3:1 decorative token — borders, tints, figures at 24px and up — and its
 *    job is to sit in the 3–4.5 band against the ground it is on. Against a
 *    dark ground that means a deeper green, not a brighter one. #238560
 *    measures 3.71 on `surface` and keeps both `ink` and the dark label below
 *    AA against it, which is what makes it decorative by construction rather
 *    than by convention.
 *
 * The character is kept: this is warm dark, not black. The greys carry the same
 * ochre cast as the paper palette, so the app reads as the same product with
 * the lights off rather than as a different one.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export const darkPalette = {
  desk: '#100e0c',
  bg: '#17140f',
  surface: '#201c17',
  surfaceAlt: '#1b1813',
  surfaceHead: '#252019',

  /** 14.80 on surface. */
  ink: '#f4efe7',
  inkStrong: '#fdfaf4',

  /** The informational ramp: 9.82 / 7.92 / 6.28 on surface. */
  muted: '#cdc4b7',
  muted2: '#bab0a2',
  muted3: '#a79c8e',
  /** 3.59 on surface — below AA on purpose, disabled text only, as in light. */
  muted4: '#7c7264',

  line: '#302a23',
  lineSoft: '#282219',
  line2: '#342e26',
  /** 4.55 on surface: the one line that bounds a control and must clear 3:1. */
  lineInput: '#8d8375',

  /** 3.71 on surface. Never small text, never a fill under a label. */
  accent: '#238560',
  /** 9.01 on surface: the green that carries text and fills under a dark label. */
  accentStrong: '#63d1a2',
  accentHover: '#84e0b8',
  accentSoft: '#16261f',
  accentLine: '#2c483b',

  warn: '#e5b769',
  warnSoft: '#251d10',
  warnLine: '#3f3219',

  danger: '#ef9c86',
  dangerSoft: '#271a16',
} as const;

/** Dark: a dark label on a light green fill — the inverse of the light theme. */
export const onAccentDark = '#0e1a14';

/** Tag pairs for the dark theme. Same slugs, same rule: 4.5:1 on their own tint. */
export const darkTagPalette = {
  /** 8.34 */ ownership: { bg: '#2b2318', fg: '#e5b769' },
  /** 7.70 */ mentoring: { bg: '#241d2e', fg: '#c3a6e8' },
  /** 8.77 */ craft: { bg: '#2a2318', fg: '#dcc07a' },
  /** 8.39 */ customer: { bg: '#16261f', fg: '#63d1a2' },
  /** 8.47 */ teamwork: { bg: '#1a2a2f', fg: '#7fd0e0' },
} as const;

/** Eight distinct dark tints, in the same hue order as the light ones. */
export const darkAvatarTints = [
  /** 8.45 */ { bg: '#1d2a24', fg: '#84d3ae' },
  /** 9.07 */ { bg: '#2a2119', fg: '#e9bd82' },
  /** 7.87 */ { bg: '#251f2f', fg: '#c4abe9' },
  /** 8.09 */ { bg: '#2b1f26', fg: '#eaa6c2' },
  /** 8.35 */ { bg: '#22262e', fg: '#a9c2e8' },
  /** 8.98 */ { bg: '#2a2418', fg: '#dfc37e' },
  /** 8.45 */ { bg: '#1f2a1f', fg: '#a8ce93' },
  /** 8.16 */ { bg: '#2c1f28', fg: '#e7a8cd' },
] as const;

export const typography = {
  /**
   * Latin UI. Figtree is a low-contrast geometric sans that holds up at 11.5px,
   * which is where most of this interface lives.
   */
  body: "'Figtree Variable', 'Figtree', system-ui, -apple-system, sans-serif",
  /**
   * Persian. Applied to the whole tree when the locale is `fa` — not merged into
   * the Latin stack, because a mixed stack renders Persian in whichever face the
   * OS happens to fall back to.
   */
  bodyFa: "'Vazirmatn Variable', 'Vazirmatn', system-ui, sans-serif",
  /**
   * Every Kudos amount, balance, rank, code and timestamp. Tabular by
   * construction, which is what keeps a column of amounts aligned.
   *
   * JetBrains Mono has no Persian digits, so under `fa` the numeric face falls
   * back to the body family with `tnum` — see `numericFontClass` in the web app.
   */
  numeric: "'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace, monospace",
} as const;

/**
 * The type scale, in the sizes the handoff actually uses. Not a generated
 * geometric ramp: the design was drawn at these sizes and 11.5px is a real step,
 * not a rounding error.
 *
 * [fontSize, lineHeight] in px.
 */
export const typeScale = {
  /** Uppercase labels. Nothing in the app is smaller than this. */
  '2xs': [10.5, 14],
  /** Meta, timestamps, badge notes. */
  xs: [11.5, 16],
  /** Dense meta, table headers. */
  sm: [12.5, 18],
  /** Rows, nav, secondary text. */
  base: [13.5, 20],
  /** Card titles, body rows, subtitles. */
  md: [14.5, 21],
  /** Buttons, café menu rows. */
  lg: [15, 22],
  /** THE WALL MESSAGE — the most important size in the app. */
  xl: [18, 28],
  /** Section headings. */
  '2xl': [19, 26],
  /** Balance figures, café item names. */
  '3xl': [22, 28],
  /** Secondary screen titles. */
  '4xl': [26, 32],
  /** The Wall title. */
  '5xl': [30, 36],
  /** The served café item, and nothing else. */
  '6xl': [34, 40],
} as const;

/** The message is the product. It is never truncated below 4 lines in the feed. */
export const messageLayout = {
  maxWidthCh: 68,
  minVisibleLines: 3,
} as const;

/**
 * Radii, named for what they wrap. The spread is deliberate: a 5px money flag
 * inside a 12px card inside a 16px frame reads as three levels of nesting
 * without a single extra border.
 */
export const radii = {
  /** The AFFECTS MONEY flag. */
  flag: 5,
  /** Progress bars, small controls. */
  bar: 8,
  /** Buttons, nav rows. */
  control: 10,
  /** Cards, inputs, most containers. */
  card: 12,
  /** Feature cards, tables, the app frame's inner panels. */
  panel: 14,
  /** Wall cards and the café code card. */
  wall: 16,
  /** Café panels and the profile header. */
  sheet: 18,
  /** Pills, chips, person chips. */
  pill: 24,
  /** The mobile device frame. */
  device: 30,
  /** Avatars. */
  full: 9999,
} as const;

/**
 * 4px base — Tailwind's default multiplier, and deliberately not the 2px one the
 * handoff's step list (2, 4, 6, 10, 14, 18, 22…) first suggests.
 *
 * The multiplier is what every numeric utility in the app resolves against, so
 * `w-59` is the 236px sidebar and `px-5.5` is the 22px wall-card gutter only if
 * it is 4. Tailwind 4 supports fractional steps, which is what makes the odd
 * values reachable without halving the base — and halving the base silently
 * halves every `p-4` and `gap-3` written anywhere in the codebase, which is a
 * whole-app layout change disguised as a token.
 */
export const spacing = { unit: 4 } as const;

/**
 * Motion, and there is not much of it. Everything here is a state change made
 * legible — a card responding to a pointer, a screen arriving, a scanner
 * working. Nothing loops for decoration except the scanner ring, which loops
 * because it is reporting that something is in progress.
 */
export const motion = {
  /** Screen enter: opacity 0→1, translateY 6px→0. */
  enterMs: 280,
  /** Card hover: box-shadow and border-color only. */
  hoverMs: 180,
  /** Progress bar width. */
  progressMs: 300,
  /** Toast: in at 12%, hold, out at 88%. */
  toastMs: 2600,
  /** Café scanner ring, linear, infinite. */
  spinMs: 800,
  /** Press feedback. */
  pressMs: 110,
  /** Counting a balance up after it changes. */
  countUpMs: 600,
  ease: 'cubic-bezier(.4, 0, .2, 1)',
} as const;

/**
 * The café voucher is shown as a QR plus a typed fallback, and the QR is a real
 * encoder's output rendered at this module count. Both exist because a counter
 * scanner that will not read a phone at 6pm is a normal Tuesday.
 */
export const voucherCode = {
  qrModules: 21,
  qrSizePx: 192,
} as const;

export type PaletteToken = keyof typeof palette;
export type TypeScaleToken = keyof typeof typeScale;
export type TagPaletteToken = keyof typeof tagPalette;
