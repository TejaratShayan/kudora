import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { SUPPORTED_LOCALES, type Locale } from '@kudora/shared';

import { cn } from '@/lib/cn';
import { Popover } from '@/components/primitives/Popover';
import { useUiStore } from '@/stores/ui';

/** Each locale is named in its OWN language. Nobody looks for "Persian". */
const NAMES: Record<Locale, string> = {
  fa: 'فارسی',
  en: 'English',
};

/**
 * Switching locale here does three things at once, and all three are required:
 *
 *   1. i18next changes language (the strings);
 *   2. `lang` changes on <html> (hyphenation, speech synthesis, font matching);
 *   3. `dir` changes on <html> (the entire layout).
 *
 * Because every component in this app is written with logical properties,
 * step 3 is the whole of RTL support — there is no mirrored stylesheet to keep
 * in sync, and no component has to know which direction it is in except the
 * handful that are deliberately direction-AWARE (coin flight, the
 * sender→receiver connector, progress fills).
 */
export function LocaleSwitcher() {
  const { t, i18n } = useTranslation();
  const locale = useUiStore((s) => s.locale);
  const setLocale = useUiStore((s) => s.setLocale);

  useEffect(() => {
    if (i18n.language !== locale) void i18n.changeLanguage(locale);
  }, [locale, i18n]);

  return (
    <Popover
      label={t('header.language')}
      className="w-40"
      trigger={(props) => (
        <button
          type="button"
          {...props}
          aria-label={t('header.language')}
          className="inline-flex h-10 items-center justify-center rounded-chip border border-border px-3 text-sm text-text-muted transition-colors hover:border-border-strong hover:text-text"
        >
          {locale.toUpperCase()}
        </button>
      )}
    >
      <ul className="flex flex-col gap-0.5">
        {SUPPORTED_LOCALES.map((value) => (
          <li key={value}>
            <button
              type="button"
              lang={value}
              onClick={() => setLocale(value)}
              aria-current={locale === value}
              className={cn(
                'flex w-full items-center justify-between gap-2 rounded-chip px-3 py-2 text-sm transition-colors',
                locale === value
                  ? 'bg-sunken font-medium text-text'
                  : 'text-text-muted hover:bg-sunken hover:text-text',
              )}
            >
              <span>{NAMES[value]}</span>
              <span className="text-xs text-text-faint">{value.toUpperCase()}</span>
            </button>
          </li>
        ))}
      </ul>
    </Popover>
  );
}
