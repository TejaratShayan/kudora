import { describe, expect, it } from 'vitest';

// eslint-disable-next-line import/no-unresolved -- Vite's ?raw loader
import html from '../../index.html?raw';

import { STORAGE_KEYS, DEFAULT_LOCALE } from './ui';

/**
 * index.html carries a tiny pre-paint script that applies the stored theme and
 * locale before React loads, so the app never flashes the wrong scheme or the
 * wrong reading direction. That script cannot import anything — it has to run
 * before the module graph exists — so the storage keys are duplicated there.
 *
 * A duplicated constant that nothing checks is a constant that will drift, and
 * the symptom would be subtle: the app would simply forget your theme.
 */
describe('pre-paint script agrees with the UI store', () => {
  it('uses the same storage keys', () => {
    expect(html).toContain(`localStorage.getItem('${STORAGE_KEYS.theme}')`);
    expect(html).toContain(`localStorage.getItem('${STORAGE_KEYS.locale}')`);
  });

  it('seeds the document with the primary display locale', () => {
    expect(DEFAULT_LOCALE).toBe('fa');
    expect(html).toContain('<html lang="fa" dir="rtl">');
  });

  it('derives dir from the locale rather than hardcoding it', () => {
    expect(html).toContain("locale === 'fa' ? 'rtl' : 'ltr'");
  });
});
