import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Every bespoke utility a component asks for must actually exist.
 *
 * `Popover` and `Modal` both applied `glass` from the day they were written and
 * nothing anywhere defined it. There were zero occurrences in the built
 * stylesheet, so both had no background, no border and no shadow — the page
 * showed straight through them. Nothing failed: an undefined class is not an
 * error in CSS or in TypeScript, it is simply a word in an attribute. It went
 * unseen for months because popovers are small and usually open over quiet
 * space, and only became obvious when a 320px emoji grid opened over body text.
 *
 * This is the check that would have caught it on the first run. It is a closed
 * vocabulary rather than a general scan, because "which of these class names is
 * ours and which is Tailwind's" cannot be decided by pattern — Tailwind accepts
 * arbitrary names and simply emits nothing for the ones it does not know, which
 * is the whole failure mode. So the list is explicit: add a name here when you
 * add a utility, and this fails until the CSS agrees.
 */

const SRC = new URL('..', import.meta.url).pathname;
const CSS = readFileSync(new URL('./global.css', import.meta.url), 'utf8');

/** The design system's own utilities. Keep in step with @utility in global.css. */
const BESPOKE = [
  'message-body',
  'tabular',
  'label-caps',
  'label-section',
  'page-shell',
  'glass',
  'card',
  'wall-card',
  'field',
  'seg-track',
  'seg-item',
  'pressable',
  'screen-enter',
  'sr-only-focusable',
  'skeleton',
  'emoji-drop',
  'spinner',
] as const;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry) && !entry.endsWith('.test.ts') && !entry.endsWith('.test.tsx')
      ? [full]
      : [];
  });
}

const SOURCE = sourceFiles(SRC)
  .map((file) => readFileSync(file, 'utf8'))
  .join('\n');

const defined = new Set(
  [...CSS.matchAll(/^@utility\s+([a-z-]+)/gm)].map((match) => match[1] ?? ''),
);

describe('bespoke CSS utilities', () => {
  it.each(BESPOKE)('%s is defined in global.css', (name) => {
    expect(defined.has(name)).toBe(true);
  });

  it('every utility the stylesheet defines is on the list above', () => {
    // The other direction: a utility written in CSS and never added here would
    // be exempt from the check, which is how the list quietly stops meaning
    // anything.
    expect([...defined].sort()).toEqual([...BESPOKE].sort());
  });

  it('the panel utilities are actually applied by the components that need them', () => {
    // `glass` was defined nowhere AND is the only background Popover and Modal
    // have. Asserting it is still referenced keeps the pair honest: if a
    // component stops using it, this list should shrink rather than drift.
    for (const name of ['glass', 'card', 'field', 'pressable']) {
      expect(SOURCE).toContain(name);
    }
  });
});

/**
 * The wall card reads the same size in both languages.
 *
 * `.message-body` had a Persian override at `--text-2xl`, so setting the base to
 * 12px changed the English wall and left the Persian one at 19 — the same card,
 * twice the weight on screen, depending on the switch in the sidebar. And the
 * measure cap placed a right-aligned Persian message in the MIDDLE of an English
 * card, which read as centred rather than as a language.
 */
describe('the wall message', () => {
  const base = /@utility message-body \{([\s\S]*?)\n\}/.exec(CSS)?.[1] ?? '';
  const persian = /html\[lang='fa'\] \.message-body \{([\s\S]*?)\n\}/.exec(CSS)?.[1] ?? '';

  it('sets one size, and Persian does not override it', () => {
    expect(base).toContain('font-size: 12px');
    expect(persian).not.toContain('font-size');
  });

  it('keeps the extra Persian leading, which is not about apparent size', () => {
    // A cursive script with tall ascenders needs the leading; it costs no size.
    expect(persian).toContain('line-height');
  });

  it('has no measure cap, so a message aligns to its own side of the card', () => {
    // With a cap, the block sits at the page's start and right-aligned text
    // lands mid-card. Full width lets `text-align: start` do the whole job.
    expect(base).not.toContain('max-inline-size');
  });
});
