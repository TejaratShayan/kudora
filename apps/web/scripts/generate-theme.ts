/**
 * Generates `src/styles/theme.generated.css` from the design tokens.
 *
 * Why a generator instead of a hand-written `@theme` block: DESIGN.md says
 * nothing in the UI may hardcode a colour, radius, duration or font size, and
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
  paletteInk,
  typography,
  typeScale,
  radii,
  spacing,
  motion,
  coinColumn,
  messageLayout,
} from '@kudora/shared';

import { semantic, avatarHues, extraMotion } from '../src/theme/local-tokens.ts';

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../src/styles/theme.generated.css');

/** `plum2` -> `plum-2`, `marigoldInk` -> `marigold-ink`. */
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
  '/*',
  ' * Dark mode is an explicit attribute on <html>, not a media query alone, because',
  ' * DESIGN.md §1 makes dark mode a designed scheme the user can choose (and TV mode',
  ' * defaults to). The media query is the fallback when no choice has been made.',
  ' */',
  "@custom-variant dark (&:where([data-theme='dark'], [data-theme='dark'] *));",
  '',
  '@theme {',
);

section('Palette — hue lives in @kudora/shared, nowhere else');
for (const [key, hex] of Object.entries(palette)) push(`  --color-${kebab(key)}: ${hex};`);
blank();

section('Text-safe accent variants. On light surfaces, accents as TEXT use these.');
for (const [key, hex] of Object.entries(paletteInk)) push(`  --color-${kebab(key)}: ${hex};`);
blank();

section('HARD RULE: white on marigold is 3.77 and fails AA. ink on marigold is 9.38.');
section('`text-on-marigold` is the ONLY permitted text colour on a marigold fill.');
push(`  --color-on-marigold: var(--color-ink);`);
blank();

section('Typography. One body family for both scripts — see DESIGN.md §2.');
push(`  --font-display: ${typography.display};`);
push(`  --font-body: ${typography.body};`);
push(`  --font-numeric: ${typography.numeric};`);
push(`  --default-font-family: var(--font-body);`);
blank();

section(`Type scale, base 16, ratio ~1.2. Display face starts at 2xl.`);
for (const [key, [size, leading]] of Object.entries(typeScale)) {
  push(`  --text-${key}: ${size}px;`);
  push(`  --text-${key}--line-height: ${leading}px;`);
}
blank();

section('The message is the product: base/26, max 68ch, never below 4 lines.');
push(`  --message-max-width: ${messageLayout.maxWidthCh}ch;`);
push(`  --message-min-lines: ${messageLayout.minVisibleLines};`);
blank();

section('Radii');
for (const [key, value] of Object.entries(radii)) push(`  --radius-${kebab(key)}: ${value}px;`);
blank();

section(`Spacing rhythm — Tailwind's spacing multiplier.`);
push(`  --spacing: ${spacing.unit}px;`);
blank();

section('Motion. Springs are consumed from TS by `motion`; these are the CSS half.');
push(`  --ease-kudora: ${motion.easeOut.curve};`);
push(`  --duration-kudora: ${motion.easeOut.durationMs}ms;`);
push(`  --duration-count-up: ${motion.countUpMs}ms;`);
push(`  --duration-coin-flight: ${motion.coinFlightMs}ms;`);
push(`  --duration-specular: ${coinColumn.specularLoopMs}ms;`);
push(`  --duration-overdraft: ${extraMotion.overdraftShakeMs}ms;`);
push(`  --duration-insert-marker: ${extraMotion.insertMarkerMs}ms;`);
push(`  --duration-dissolve: ${extraMotion.dissolveMs}ms;`);
push(`  --stagger-list: ${motion.staggerListMs}ms;`);
blank();

section('The signature element.');
push(`  --coin-denomination: ${coinColumn.denomination};`);
push(`  --coin-count-default: ${coinColumn.coinCount};`);
push('}');
blank();

/* ── Runtime scheme layer ─────────────────────────────────────────────────── */

const schemeBlock = (which: 'light' | 'dark'): string[] =>
  Object.entries(semantic[which]).map(([key, value]) => `  --k-${kebab(key)}: ${value};`);

const hueBlock = (): string[] =>
  avatarHues.map((value, i) => `  --k-avatar-hue-${i}: ${value};`);

push(
  '/*',
  ' * Two designed schemes, not one inverted. Light: paper canvas, white cards, warm',
  ' * plum-tinted shadows, accents at *-ink strength for text. Dark: ink canvas, plum',
  ' * cards, NO shadows at all — elevation is a 1px rgba(255,255,255,.06) inner top',
  ' * border — and accents at full chroma.',
  ' */',
  ':root {',
  '  color-scheme: light;',
  ...schemeBlock('light'),
  '',
  '  /* Initials avatars are the normal case (only 11% of the directory has a photo). */',
  ...hueBlock(),
  `  --k-avatar-hue-count: ${avatarHues.length};`,
  '}',
  '',
  "/* Explicit user choice wins over the OS. */",
  ":root[data-theme='dark'] {",
  '  color-scheme: dark;',
  ...schemeBlock('dark'),
  '}',
  '',
  '@media (prefers-color-scheme: dark) {',
  "  :root:not([data-theme='light']):not([data-theme='dark']) {",
  '    color-scheme: dark;',
  ...schemeBlock('dark').map((l) => `  ${l}`),
  '  }',
  '}',
  '',
  '/*',
  ' * `inline` so utilities emit `var(--k-*)` rather than the resolved value —',
  ' * that is what lets one attribute flip on <html> restyle the whole app.',
  ' */',
  '@theme inline {',
);

for (const key of Object.keys(semantic.light)) {
  const name = kebab(key);
  if (name.startsWith('shadow-')) push(`  --${name}: var(--k-${name});`);
  else if (name === 'elevation-border') push(`  --color-elevation-border: var(--k-${name});`);
  else push(`  --color-${name}: var(--k-${name});`);
}
avatarHues.forEach((_, i) => push(`  --color-avatar-${i}: var(--k-avatar-hue-${i});`));
push('}', '');

const css = lines.join('\n');

if (process.argv.includes('--check')) {
  const current = existsSync(OUT) ? readFileSync(OUT, 'utf8') : '';
  if (current !== css) {
    console.error(
      'theme.generated.css is stale. Run `pnpm --filter @kudora/web theme:gen`.',
    );
    process.exit(1);
  }
  console.log('theme.generated.css is up to date.');
} else {
  writeFileSync(OUT, css, 'utf8');
  console.log(`wrote ${OUT} (${css.split('\n').length} lines)`);
}
