import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { SUPPORTED_LOCALES, type Locale } from '@kudora/shared';

import { useUiStore } from '@/stores/ui';

/** Each locale is named in its OWN language. Nobody looks for "Persian". */
const NAMES: Record<Locale, string> = {
  fa: 'فارسی',
  en: 'English',
};

/**
 * Two languages, both first-class, so this is a segmented control rather than a
 * menu: a menu implies a default and a list of alternatives, and Persian is not
 * an alternative to anything here.
 *
 * Switching does three things at once, and all three are required:
 *
 *   1. i18next changes language (the strings);
 *   2. `lang` changes on <html> (hyphenation, speech synthesis, font matching —
 *      and in this design, the entire font family, since Figtree has no Persian);
 *   3. `dir` changes on <html> (the whole layout).
 *
 * Because every component in this app is written with logical properties, step 3
 * is the whole of RTL support: there is no mirrored stylesheet to keep in sync.
 */
export function LocaleSwitcher() {
  const { i18n } = useTranslation();
  const locale = useUiStore((s) => s.locale);
  const setLocale = useUiStore((s) => s.setLocale);

  useEffect(() => {
    if (i18n.language !== locale) void i18n.changeLanguage(locale);
  }, [locale, i18n]);

  return (
    /* Full width with equal segments, matching PanelSwitcher directly above it:
       three stacked controls of three different widths read as an accident. */
    <div className="seg-track w-full" role="group">
      {SUPPORTED_LOCALES.map((value) => (
        <button
          key={value}
          type="button"
          lang={value}
          onClick={() => setLocale(value)}
          aria-pressed={locale === value}
          className="seg-item flex-1 px-2 py-1 text-xs"
        >
          {NAMES[value]}
        </button>
      ))}
    </div>
  );
}
