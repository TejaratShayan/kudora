import { describe, expect, it } from 'vitest';
import { onMarigold, palette } from '@kudora/shared';

import { FORBIDDEN_ON_MARIGOLD, MARIGOLD_FILL, MARIGOLD_FILL_INTERACTIVE } from './fills';

/**
 * The lint rule DESIGN.md §1 asks for, as a test.
 *
 * "Never put white on marigold" is not a style preference: white on marigold
 * measures 3.77 and fails WCAG AA, and it is the single most likely
 * accessibility regression in this palette. The plan says it must be enforced
 * mechanically rather than remembered, so this reads the entire source tree and
 * fails the build if a marigold background and a light text utility ever appear
 * in the same class string.
 *
 * It greps rather than parsing an AST on purpose: the failure mode being
 * guarded against is someone hand-writing `className="bg-marigold text-white"`,
 * and that is exactly a string match. A false positive costs thirty seconds; a
 * false negative ships an inaccessible button.
 *
 * `import.meta.glob` rather than `node:fs` so the guard needs no Node types and
 * runs identically in any environment vitest is pointed at.
 */
const sources = import.meta.glob('../**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;


/** Class strings, roughly: the contents of className="..." / className={...}. */
const CLASS_ATTR = /class(?:Name)?\s*=\s*(?:"([^"]*)"|\{([^}]*)\})/gs;

describe('marigold fills never carry light text', () => {
  const files = Object.entries(sources).filter(([path]) => !path.includes('marigold.test'));

  it('finds source files to check', () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it.each(files)('%s', (_path, source) => {
    const offences: string[] = [];

    for (const match of source.matchAll(CLASS_ATTR)) {
      const value = match[1] ?? match[2] ?? '';
      if (!/\bbg-marigold\b/.test(value)) continue;

      for (const forbidden of FORBIDDEN_ON_MARIGOLD) {
        if (new RegExp(`\\b${forbidden}\\b`).test(value)) {
          offences.push(`${forbidden} alongside bg-marigold in: ${value.trim().slice(0, 120)}`);
        }
      }
    }

    expect(offences).toEqual([]);
  });

  /**
   * The token half of the rule. `--color-on-marigold` is generated from
   * `onMarigold` in @kudora/shared, so asserting the shared value is asserting
   * what the CSS will contain — and unlike reading the stylesheet, it does not
   * depend on vitest's CSS handling.
   */
  it('the only permitted pairing resolves to ink', () => {
    expect(onMarigold).toBe(palette.ink);
    expect(MARIGOLD_FILL).toContain('text-on-marigold');
    expect(MARIGOLD_FILL_INTERACTIVE).toContain('text-on-marigold');
  });
});
