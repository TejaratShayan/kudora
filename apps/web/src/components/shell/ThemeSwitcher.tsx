import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { useUiStore, type ThemeChoice } from '@/stores/ui';

/**
 * Light, dark, or whatever the machine says.
 *
 * ── Three options, not a toggle ──────────────────────────────────────────────
 *
 * A two-state switch has to answer "what does it show before anybody touches
 * it?", and every answer is wrong: showing "light" while the OS is dark makes
 * the control look broken, and flipping it to match the OS makes the person's
 * first click a no-op. A third state names the thing that is actually happening
 * — "follow the system" — and makes both of the others an explicit override.
 *
 * `system` is the default, and choosing it REMOVES `data-theme` rather than
 * writing a value, so the CSS media query takes over again. That is why the
 * generated theme guards the media query with `:not([data-theme='light'])`:
 * without it, somebody who has explicitly chosen light on a dark machine would
 * be overruled, which is the classic "the toggle does nothing at night" bug.
 *
 * The same segmented control as the language switcher, in the same corner, for
 * the same reason: these are both preferences about how the app looks, and
 * neither is a setting anybody should have to find in a menu.
 */
const CHOICES: readonly ThemeChoice[] = ['light', 'system', 'dark'];

export function ThemeSwitcher({ block = false }: { block?: boolean }) {
  const { t } = useTranslation();
  const theme = useUiStore((s) => s.theme);
  const setTheme = useUiStore((s) => s.setTheme);

  return (
    <div className={cn('seg-track', block && 'w-full')} role="group" aria-label={t('theme.label')}>
      {CHOICES.map((value) => (
        <button
          key={value}
          type="button"
          onClick={() => setTheme(value)}
          aria-pressed={theme === value}
          className={cn('seg-item px-2 py-1 text-xs', block && 'flex-1')}
        >
          {t(`theme.${value}`)}
        </button>
      ))}
    </div>
  );
}
