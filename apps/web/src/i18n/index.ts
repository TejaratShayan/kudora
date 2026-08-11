import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { SUPPORTED_LOCALES, type Locale } from '@kudora/shared';

import { en } from './en';
import { fa } from './fa';
import { faPlayful } from './fa-playful';

/**
 * A DEEP COPY of the Persian table, taken before i18next ever sees it.
 *
 * This is not defensive habit — it is a fix for a bug that shipped and was
 * caught in the browser. `addResourceBundle(…, deep, overwrite)` merges into
 * the store's own pack, and the store holds THE SAME OBJECT that was passed in
 * `resources` at init. So applying the playful overlay mutated the imported
 * `fa` module in place, and turning the tone back off merged `fa` — by then
 * already containing the jokes — over itself. The toggle went on and never came
 * back off, and the switch read `false` while the app read playful.
 *
 * `structuredClone` at module load is the whole fix: restore from a copy the
 * merge can never reach.
 */
const SOBER_FA = structuredClone(fa);

export const resources = {
  en: { translation: en },
  fa: { translation: fa },
} as const;

/**
 * i18next setup.
 *
 * Two deliberate choices:
 *
 *  - `fallbackLng: 'en'`, and `lng` defaults to `en` as well. Both locales are
 *    first-class and the Persian table is complete — the i18n test asserts that
 *    `fa` covers every `en` key — but a first visit lands in English and the
 *    switch is one click away in the sidebar.
 *  - No language detector plugin. The locale lives in the UI store, which also
 *    owns `dir` and `lang` on <html>; a second source of truth for "what
 *    language is this" is how an app ends up LTR in Persian.
 */
export function initI18n(locale: Locale): typeof i18n {
  if (!i18n.isInitialized) {
    void i18n.use(initReactI18next).init({
      resources,
      lng: locale,
      fallbackLng: 'en',
      supportedLngs: [...SUPPORTED_LOCALES],
      defaultNS: 'translation',
      interpolation: {
        // React already escapes. Double-escaping mangles Persian punctuation.
        escapeValue: false,
      },
      /*
       * Every numeric placeholder in the resources is written `{{x, number}}`,
       * which routes it through Intl for the ACTIVE language. Without it a
       * Persian string renders "14 سکه مانده" with Latin digits — the single
       * most common way a right-to-left build gives itself away. Values that
       * arrive already formatted (Kudos amounts, dates) are interpolated bare.
       */
      returnNull: false,
    });
  } else if (i18n.language !== locale) {
    void i18n.changeLanguage(locale);
  }
  return i18n;
}

/**
 * Turn the playful Persian tone on or off at runtime.
 *
 * Implemented as a resource-bundle OVERLAY rather than a fourth locale, for two
 * reasons. A separate language code would have to carry `dir`, the font stack
 * and the Persian calendar all over again; and `addResourceBundle` with deep
 * merge is exactly the semantics wanted — the playful table is partial, and
 * every key it omits keeps the sober Persian underneath.
 *
 * Turning it OFF restores the original bundle rather than deleting keys,
 * because a deep merge cannot be un-merged: removing the overlay would leave
 * whichever keys it had overwritten still overwritten.
 */
export function setPlayfulPersian(on: boolean): void {
  if (!i18n.isInitialized) return;
  // `deep: true, overwrite: true` — merge into what is there rather than
  // replacing the namespace, so partial coverage works.
  i18n.addResourceBundle('fa', 'translation', on ? faPlayful : SOBER_FA, true, true);
  // Nothing re-renders on a bundle change by itself; this is the event the
  // react-i18next provider listens to.
  i18n.emit('languageChanged', i18n.language);
}

export { i18n };
