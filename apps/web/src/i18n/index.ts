import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { SUPPORTED_LOCALES, type Locale } from '@kudora/shared';

import { en } from './en';
import { fa } from './fa';

export const resources = {
  en: { translation: en },
  fa: { translation: fa },
} as const;

/**
 * i18next setup.
 *
 * Two deliberate choices:
 *
 *  - `fallbackLng: 'en'` but `lng` defaults to `fa`. Persian is the primary
 *    display locale for this deployment; English is the second locale, not the
 *    source of truth. The fallback exists for a missing key, not as the default
 *    experience.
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

export { i18n };
