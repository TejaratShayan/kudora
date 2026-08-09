import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useHotkey } from '@/lib/hooks';
import { useUiStore } from '@/stores/ui';

/**
 * The ⌘K affordance.
 *
 * Two details that are easy to get wrong and that people notice:
 *
 *  - the glyph is ⌘ on Apple platforms and Ctrl everywhere else, decided from
 *    the platform rather than hardcoded, because a Windows user reading "⌘K"
 *    learns nothing;
 *  - the shortcut label is `aria-hidden` and the button carries a real
 *    accessible name, so a screen reader hears "Search" rather than
 *    "command K".
 *
 * `G` (give) is registered here too — DESIGN.md §4 gives the composer both
 * entry points — and both are suppressed while focus is in a text field, so
 * typing "give" in a message never opens a dialog.
 */
export function CommandHint() {
  const { t } = useTranslation();
  const setCommandOpen = useUiStore((s) => s.setCommandOpen);
  const openComposer = useUiStore((s) => s.openComposer);
  const [isApple, setIsApple] = useState(false);

  useEffect(() => {
    // `navigator.platform` is deprecated and lies under emulation; the user agent
    // is the supported signal, and this only decides whether to draw ⌘ or Ctrl.
    setIsApple(/mac|iphone|ipad/i.test(navigator.userAgent));
  }, []);

  const matchCommand = useCallback(
    (e: KeyboardEvent) => (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k',
    [],
  );
  const matchGive = useCallback(
    (e: KeyboardEvent) => !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'g',
    [],
  );

  useHotkey(matchCommand, () => setCommandOpen(true));
  useHotkey(matchGive, openComposer);

  return (
    <button
      type="button"
      onClick={() => setCommandOpen(true)}
      aria-label={t('common.search')}
      className="hidden h-10 items-center gap-2 rounded-chip border border-border ps-3 pe-2 text-sm text-text-faint transition-colors hover:border-border-strong hover:text-text-muted lg:inline-flex"
    >
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
        <circle cx="6.2" cy="6.2" r="4.2" stroke="currentColor" strokeWidth="1.4" />
        <path d="m9.4 9.4 2.6 2.6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
      <span>{t('header.commandHint')}</span>
      <kbd
        aria-hidden="true"
        className="rounded-chip border border-border px-1.5 py-0.5 text-xs font-medium"
      >
        {isApple ? '⌘' : 'Ctrl'}K
      </kbd>
    </button>
  );
}
