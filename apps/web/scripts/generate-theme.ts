/**
 * Generates `src/styles/theme.generated.css` from the design tokens.
 *
 * Why a generator instead of a hand-written `@theme` block: nothing in the UI
 * may hardcode a colour, radius, duration or font size, and
 * `packages/shared/src/design-tokens.ts` says the Tailwind theme is generated
 * from it so "a token added here becomes a utility class without further
 * wiring". A hand-copied CSS block would be a second source of truth that
 * silently drifts. This is the wiring.
 *
 *   pnpm --filter @kudora/web theme:gen        # rewrite the CSS
 *   pnpm --filter @kudora/web theme:check      # fail if it is stale (CI)
 *
 * The output IS committed: the dev server and build must not depend on having
 * run a codegen step first.
 */

import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

import {
  palette,
  onAccent,
  typography,
  typeScale,
  radii,
  spacing,
  motion,
  messageLayout,
  voucherCode,
  avatarTints,
  darkPalette,
  onAccentDark,
/*
 * Imported from the SOURCE, not through the package name.
 *
 * `@kudora/shared` resolves to compiled output under Node, so importing it here
 * would generate the theme from whatever was last built — which silently
 * produced a stylesheet of the previous palette the first time the brand
 * colours changed. The tokens are the input to this script; reading a stale
 * copy of them defeats the whole point of generating rather than hand-writing.
 */
} from '../../../packages/shared/src/index.js';

import {
  shadow,
  focusRing,
  semantic,
  darkSemantic,
  darkShadow,
  darkFocusRing,
  tagVars,
  avatarVars,
} from '../src/theme/local-tokens.ts';

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../src/styles/theme.generated.css');

/** `surfaceAlt` -> `surface-alt`, `muted2` -> `muted-2`, `lineInput` -> `line-input`. */
const kebab = (key: string): string =>
  key
    .replace(/([a-z])([A-Z])/g, '$1-$2')
    .replace(/([a-zA-Z])(\d)/g, '$1-$2')
    .toLowerCase();

const lines: string[] = [];
const push = (...l: string[]): void => void lines.push(...l);
const blank = (): void => void lines.push('');
const section = (title: string): void => push(`  /* ${title} */`);

push(
  '/*',
  ' * GENERATED FILE — do not edit.',
  ' *',
  ' * Source:  packages/shared/src/design-tokens.ts  (+ src/theme/local-tokens.ts)',
  ' * Command: pnpm --filter @kudora/web theme:gen',
  ' *',
  ' * Every colour, radius, duration and font size in the app resolves to a token',
  ' * below. If a value is not here, it is not allowed in a component.',
  ' */',
  '',
  '@theme {',
);

section('Palette. The handoff names are already semantic, so there is no second layer.');
for (const [key, hex] of Object.entries(palette)) push(`  --color-${kebab(key)}: ${hex};`);
blank();

section('HARD RULE: white on accent is 4.55 and passes; ink on accent is 3.2 and does not.');
section('`text-on-accent` is the ONLY permitted text colour on an accent fill.');
push(`  --color-on-accent: ${onAccent};`);
blank();

section('Non-hue semantics.');
for (const [key, value] of Object.entries(semantic)) push(`  --color-${kebab(key)}: ${value};`);
push(`  --color-focus: ${focusRing.color};`);
push(`  --shadow-focus: ${focusRing.glow};`);
blank();

section('Shadows. A paper design: the hairline does the work, these finish the job.');
for (const [key, value] of Object.entries(shadow)) push(`  --shadow-${kebab(key)}: ${value};`);
blank();

section('Typography. Latin and Persian are separate faces, swapped on <html lang>.');
push(`  --font-body: ${typography.body};`);
push(`  --font-body-fa: ${typography.bodyFa};`);
push(`  --font-numeric: ${typography.numeric};`);
push(`  --default-font-family: var(--font-body);`);
blank();

section('Type scale — the sizes the design was actually drawn at. Nothing below 10.5px.');
for (const [key, [size, leading]] of Object.entries(typeScale)) {
  push(`  --text-${key}: ${size}px;`);
  push(`  --text-${key}--line-height: ${leading}px;`);
}
blank();

section('The message is the product: 18/28, max 68ch, never fewer than 3 lines reserved.');
push(`  --message-max-width: ${messageLayout.maxWidthCh}ch;`);
push(`  --message-min-lines: ${messageLayout.minVisibleLines};`);
blank();

section('Radii, named for what they wrap.');
for (const [key, value] of Object.entries(radii)) push(`  --radius-${kebab(key)}: ${value}px;`);
blank();

section(`Spacing rhythm — Tailwind's spacing multiplier.`);
push(`  --spacing: ${spacing.unit}px;`);
blank();

section('Motion. Short, and every entry is a state change made legible.');
push(`  --ease-kudora: ${motion.ease};`);
push(`  --duration-enter: ${motion.enterMs}ms;`);
push(`  --duration-hover: ${motion.hoverMs}ms;`);
push(`  --duration-progress: ${motion.progressMs}ms;`);
push(`  --duration-toast: ${motion.toastMs}ms;`);
push(`  --duration-spin: ${motion.spinMs}ms;`);
push(`  --duration-press: ${motion.pressMs}ms;`);
push(`  --duration-count-up: ${motion.countUpMs}ms;`);
blank();

section('The café voucher.');
push(`  --qr-modules: ${voucherCode.qrModules};`);
push(`  --qr-size: ${voucherCode.qrSizePx}px;`);
push('}');
blank();

/* ── Runtime layer ────────────────────────────────────────────────────────── */

/**
 * Two schemes, and the light one is still the default.
 *
 * The handoff is a single light design and dark mode was a documented non-goal
 * for months. It was then asked for, so it exists — built to the same contract
 * rather than by lightening the light values, and `design-tokens.test.ts` runs
 * the whole contrast contract twice, once per palette.
 *
 * ── How a theme is chosen ───────────────────────────────────────────────────
 *
 * `[data-theme]` on <html> is the explicit choice and always wins.
 * `prefers-color-scheme` applies only when no choice has been made — expressed
 * as `:root:not([data-theme='light'])` so that somebody who has explicitly
 * chosen light keeps light on a machine set to dark. Getting that guard wrong is
 * the classic bug where the toggle appears to do nothing at night.
 *
 * `color-scheme` is set per theme so the browser paints form controls,
 * scrollbars and the canvas to match rather than leaving white scrollbars down
 * the side of a dark page.
 */
const darkVars = (): string[] => [
  `  color-scheme: dark;`,
  ...Object.entries(darkPalette).map(([key, hex]) => `  --color-${kebab(key)}: ${hex};`),
  `  --color-on-accent: ${onAccentDark};`,
  /*
   * The non-hue layer has to be overridden too, and forgetting it is what made
   * the first dark build look half-finished: scrims, skeletons, disabled fills
   * and every shadow kept their light values while the palette around them
   * changed.
   */
  ...Object.entries(darkSemantic).map(([key, value]) => `  --color-${kebab(key)}: ${value};`),
  ...Object.entries(darkShadow).map(([key, value]) => `  --shadow-${kebab(key)}: ${value};`),
  `  --color-focus: ${darkFocusRing.color};`,
  `  --shadow-focus: ${darkFocusRing.glow};`,
  ...tagVars(true),
  ...avatarVars(true),
];

push(
  '/*',
  ' * Indexed colour SETS: looked up at runtime by tag slug and by avatar hash, so',
  ' * no hex is ever carried through a prop.',
  ' */',
  ':root {',
  '  color-scheme: light;',
  ...tagVars(),
  ...avatarVars(),
  `  --k-avatar-count: ${avatarTints.length};`,
  '}',
  '',
  '/* The OS preference, honoured only when nobody has chosen explicitly. */',
  '@media (prefers-color-scheme: dark) {',
  "  :root:not([data-theme='light']) {",
  ...darkVars().map((line) => `  ${line}`),
  '  }',
  '}',
  '',
  '/* An explicit choice, which beats the OS in both directions. */',
  "[data-theme='dark'] {",
  ...darkVars(),
  '}',
  '',
  "[data-theme='light'] {",
  '  color-scheme: light;',
  '}',
  '',
);

const css = lines.join('\n');

if (process.argv.includes('--check')) {
  const current = existsSync(OUT) ? readFileSync(OUT, 'utf8') : '';
  if (current !== css) {
    console.error('theme.generated.css is stale. Run `pnpm --filter @kudora/web theme:gen`.');
    process.exit(1);
  }
  console.log('theme.generated.css is up to date.');
} else {
  writeFileSync(OUT, css, 'utf8');
  console.log(`wrote ${OUT} (${css.split('\n').length} lines)`);
}
