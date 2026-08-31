import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AUDIT_ACTION_LIST } from '@kudora/shared';

import { initI18n, i18n } from './index';
import { en } from './en';
import { fa } from './fa';

/**
 * Persian is the primary display locale, so the things that usually go wrong in
 * a right-to-left build are tested rather than eyeballed.
 */

function leafKeys(obj: object, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([key, value]) =>
    typeof value === 'object' && value !== null
      ? leafKeys(value as object, `${prefix}${key}.`)
      : [`${prefix}${key}`],
  );
}

describe('resources', () => {
  it('fa covers every key en defines, and adds none', () => {
    expect(leafKeys(fa).sort()).toEqual(leafKeys(en).sort());
  });

  it('every placeholder in en also appears in fa', () => {
    const placeholders = (s: string): string[] =>
      [...s.matchAll(/\{\{(\w+)(?:,[^}]*)?\}\}/g)].map((m) => m[1]!).sort();

    const walk = (a: object, b: object, path = ''): void => {
      for (const [key, value] of Object.entries(a)) {
        const other = (b as Record<string, unknown>)[key];
        if (typeof value === 'object' && value !== null) {
          walk(value as object, other as object, `${path}${key}.`);
        } else if (typeof value === 'string' && typeof other === 'string') {
          expect(placeholders(other), `${path}${key}`).toEqual(placeholders(value));
        }
      }
    };

    walk(en, fa);
  });

  /**
   * The change log renders one sentence per recorded action, keyed off a string
   * the API writes. Miss one and the screen shows a raw
   * `admin.reward.stock_adjusted` to whoever is trying to work out what
   * happened — a failure that only appears once that action first occurs, which
   * may be months after the code shipped.
   *
   * Asserting against the shared constant is the whole reason it moved out of
   * the API: there is one list, and both sides answer to it. `fa` is covered by
   * the key-parity test above.
   */
  it('every audit action has a readable sentence', () => {
    const missing = AUDIT_ACTION_LIST.filter(
      (action) => en.audit.action[action.replaceAll('.', '_') as keyof typeof en.audit.action] === undefined,
    );
    expect(missing).toEqual([]);
  });

  it('defines no audit sentence for an action nothing can write', () => {
    const known = new Set(AUDIT_ACTION_LIST.map((a) => a.replaceAll('.', '_')));
    expect(Object.keys(en.audit.action).filter((key) => !known.has(key))).toEqual([]);
  });
});

describe('numerals follow the locale', () => {
  it('renders Persian digits for fa', () => {
    initI18n('fa');
    expect(i18n.t('wallet.daysLeft', { count: 6 })).toContain('۶');
    expect(i18n.t('surveys.threshold', { count: 12 })).toContain('۱۲');
    expect(i18n.t('catalogue.inStock', { count: 40 })).toContain('۴۰');
  });

  it('renders Latin digits for en, and pluralises', async () => {
    await i18n.changeLanguage('en');
    expect(i18n.t('wallet.daysLeft', { count: 14 })).toBe('14 days left');
    /**
     * The singular form is the reason every countable string carries both `_one`
     * and `_other`. Persian's CLDR plural rules differ from English's, so a
     * hand-written "{{count}} days" would read wrong in exactly one language and
     * nobody would notice which.
     */
    expect(i18n.t('wallet.daysLeft', { count: 1 })).toBe('1 day left');
  });
});

/**
 * A plural key asked for without a count renders as the key.
 *
 * The survey editor showed a field suffixed "surveysAdmin.replies" — literally
 * that string, on screen, in production. `replies` is defined as `replies_one` /
 * `replies_other`, and i18next given no `count` has no form to choose, so it
 * falls back to echoing what it was asked for. Nothing throws, nothing warns,
 * and the raw key looks enough like a label that it survives a glance.
 *
 * Resolved against the FULL key path rather than by leaf name, because
 * `notifications.kind.anniversary` is a plain string that happens to share a
 * name with the plural `anniversary_one` under another namespace — a check that
 * matched on the last segment would report it forever.
 */
describe('plural keys', () => {
  const SRC = new URL('..', import.meta.url).pathname;

  function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((entry) => {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) return sourceFiles(full);
      return /\.tsx?$/.test(entry) ? [full] : [];
    });
  }

  /** Does `a.b.c` resolve to a plural family in the English table? */
  function isPlural(key: string): boolean {
    const parts = key.split('.');
    const leaf = parts.pop();
    if (leaf === undefined) return false;

    let node: unknown = en;
    for (const part of parts) {
      if (typeof node !== 'object' || node === null) return false;
      node = (node as Record<string, unknown>)[part];
    }
    if (typeof node !== 'object' || node === null) return false;

    const table = node as Record<string, unknown>;
    // A plural family is present as `_one`/`_other` and absent as a bare key.
    return table[leaf] === undefined && table[`${leaf}_other`] !== undefined;
  }

  it('are never called without a count', () => {
    const offenders: string[] = [];

    for (const file of sourceFiles(SRC)) {
      if (/\.test\.tsx?$/.test(file)) continue;
      const source = readFileSync(file, 'utf8');
      // `t('a.b')` with no second argument. Interpolated keys are out of reach
      // of a static check and are left to the type system and review.
      for (const match of source.matchAll(/\bt\(\s*['"`]([A-Za-z0-9_.]+)['"`]\s*\)/g)) {
        const key = match[1] ?? '';
        if (isPlural(key)) offenders.push(`${key} (${file.slice(SRC.length)})`);
      }
    }

    expect([...new Set(offenders)]).toEqual([]);
  });
});
