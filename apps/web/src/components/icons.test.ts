import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { PANEL_NAV } from '@/app/panels';
import { hasNavIcon } from './shell/NavIcon';

/**
 * Every glyph named in the app exists in the set.
 *
 * `NavIcon` returns null for a name it does not know, and `EmptyState` only
 * renders the circle when `hasNavIcon` agrees — both correct, and both silent.
 * So a typo (`name="celebration"` for `celebrations`) produces a screen with a
 * hole in it that no type, no lint rule and no render test would notice, because
 * nothing throws and the surrounding markup is fine.
 *
 * Reading the source is the only way to catch it: the names are strings chosen
 * at 40-odd call sites, and the failure is a missing thing rather than a wrong
 * one.
 */

const SRC = new URL('..', import.meta.url).pathname;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !entry.name.includes('.test.') ? [path] : [];
  });
}

/** `<NavIcon name="x" …>` and `<EmptyState icon="x" …>`, the two entry points. */
const USES = /(?:<NavIcon\s[^>]*name|\bicon)=\{?["']([a-zA-Z]+)["']\}?/g;

describe('the icon set', () => {
  it('has a glyph for every name the app asks for', () => {
    const missing = new Set<string>();

    for (const file of sourceFiles(SRC)) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(USES)) {
        const name = match[1]!;
        if (!hasNavIcon(name)) missing.add(`${name} (${file.slice(SRC.length)})`);
      }
    }

    expect([...missing]).toEqual([]);
  });

  it('has a glyph for every navigation item, including the ones looked up by key', () => {
    /*
     * The sidebar and the mobile bar pass `item.key` through, so these names
     * never appear as literals for the scan above to find. Adding a nav item
     * and forgetting its glyph gives one row in the menu with an empty space
     * where every sibling has a mark.
     */
    const keys = Object.values(PANEL_NAV).flatMap((groups) => groups.flatMap((g) => g.items.map((i) => i.key)));
    expect([...new Set(keys)].filter((key) => !hasNavIcon(key))).toEqual([]);
  });

  it('draws its own remove control rather than typing a multiplication sign', () => {
    /*
     * `×` U+00D7 was doing duty as a close button on three screens. It renders
     * at whatever weight the text font decides, never matches the 1.7 stroke
     * beside it, and on the labels editor the SAME character is a real
     * multiplier (`×2`) — one glyph meaning two things on one screen.
     *
     * It is still legitimate as a multiplier, so this checks only the shape it
     * had as a control: alone inside an element.
     */
    const offenders = sourceFiles(SRC).filter((file) =>
      />\s*×\s*<\//.test(readFileSync(file, 'utf8')),
    );
    expect(offenders.map((f) => f.slice(SRC.length))).toEqual([]);
  });
});
