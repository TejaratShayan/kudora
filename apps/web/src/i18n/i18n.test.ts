import { describe, expect, it } from 'vitest';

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
