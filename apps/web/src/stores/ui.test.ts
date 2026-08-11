import { describe, expect, it } from 'vitest';

import html from '../../index.html?raw';

import { STORAGE_KEYS, DEFAULT_LOCALE, DEFAULT_THEME } from './ui';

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

  it('seeds the document with the default locale', () => {
    // The markup and the store have to agree, or the first paint is in one
    // language and the first render is in the other.
    expect(DEFAULT_LOCALE).toBe('en');
    expect(html).toContain('<html lang="en" dir="ltr">');
  });

  it('defaults to light rather than to the operating system', () => {
    expect(DEFAULT_THEME).toBe('light');
    // Anything that is not an explicit "system" gets an explicit attribute, so a
    // first visit on a dark machine still opens in the approved light design.
    expect(html).toContain("if (theme !== 'system')");
  });

  it('derives dir from the locale rather than hardcoding it', () => {
    expect(html).toContain("locale === 'fa' ? 'rtl' : 'ltr'");
  });
});
