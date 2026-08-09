import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { Popover } from '@/components/primitives/Popover';
import { applyDocumentChrome, useUiStore, type ThemeChoice } from '@/stores/ui';

interface ThemeOption {
  value: ThemeChoice;
  key: string;
  glyph: string;
}

/**
 * `system` is declared separately and then included, so the fallback below is a
 * real element of the list rather than `CHOICES[2]!` — the assertion was correct
 * and unprovable, which is the worst combination to leave in a file.
 */
const SYSTEM_CHOICE: ThemeOption = { value: 'system', key: 'header.themeSystem', glyph: '◐' };

const CHOICES: readonly ThemeOption[] = [
  { value: 'light', key: 'header.themeLight', glyph: '☀' },
  { value: 'dark', key: 'header.themeDark', glyph: '☾' },
  SYSTEM_CHOICE,
];

/**
 * Flips `data-theme` on <html>, which is what the generated theme layer keys
 * off. It is a real scheme switch, not a class on a subtree: `color-scheme`
 * changes with it, so form controls, scrollbars and the browser's own UA
 * surfaces follow, and dark mode is the DESIGNED dark scheme rather than an
 * inversion of the light one.
 *
 * `system` removes the attribute entirely and lets the media-query branch win —
 * which is why the CSS has a `:not([data-theme])` guard rather than relying on
 * specificity.
 */
export function ThemeSwitcher() {
  const { t } = useTranslation();
  const theme = useUiStore((s) => s.theme);
  const locale = useUiStore((s) => s.locale);
  const setTheme = useUiStore((s) => s.setTheme);

  // Re-assert on mount so the store and the pre-paint script cannot disagree.
  useEffect(() => {
    applyDocumentChrome(theme, locale);
  }, [theme, locale]);

  // Falls back to `system`, which is also the stored default.
  const active = CHOICES.find((c) => c.value === theme) ?? SYSTEM_CHOICE;

  return (
    <Popover
      label={t('header.theme')}
      className="w-44"
      trigger={(props) => (
        <button
          type="button"
          {...props}
          aria-label={t('header.theme')}
          className="inline-flex h-10 w-10 items-center justify-center rounded-chip border border-border text-text-muted transition-colors hover:border-border-strong hover:text-text"
        >
          <span aria-hidden="true">{active.glyph}</span>
        </button>
      )}
    >
      <ul className="flex flex-col gap-0.5">
        {CHOICES.map((choice) => (
          <li key={choice.value}>
            <button
              type="button"
              onClick={() => setTheme(choice.value)}
              aria-current={theme === choice.value}
              className={cn(
                'flex w-full items-center gap-2 rounded-chip px-3 py-2 text-sm transition-colors',
                theme === choice.value
                  ? 'bg-sunken font-medium text-text'
                  : 'text-text-muted hover:bg-sunken hover:text-text',
              )}
            >
              <span aria-hidden="true">{choice.glyph}</span>
              {t(choice.key)}
            </button>
          </li>
        ))}
      </ul>
    </Popover>
  );
}
