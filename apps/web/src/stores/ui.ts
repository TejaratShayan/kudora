import { create } from 'zustand';
import { isRtl, SUPPORTED_LOCALES, type Locale } from '@kudora/shared';

export type ThemeChoice = 'light' | 'dark' | 'system';

/**
 * Storage keys are duplicated in index.html's pre-paint script on purpose: that
 * script must run before any JS module loads, so it cannot import them. They are
 * asserted equal by a unit test rather than left to memory.
 */
export const STORAGE_KEYS = {
  theme: 'kudora.theme',
  locale: 'kudora.locale',
} as const;

/**
 * English is the default. Persian is not a fallback and not a translation —
 * both locales are first-class, the Persian table is complete, and the switch is
 * one click in the sidebar — but a first visit lands in English.
 */
export const DEFAULT_LOCALE: Locale = 'en';

/**
 * Light is the default, rather than following the operating system.
 *
 * `system` remains available and is what the middle segment of the theme control
 * selects. It is not the DEFAULT because the approved design is the light one:
 * somebody opening this for the first time on a machine set to dark should see
 * the product as it was designed, then choose otherwise if they want to.
 */
export const DEFAULT_THEME: ThemeChoice = 'light';

function read<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    return allowed.includes(value as T) ? (value as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode — the choice simply does not survive the session */
  }
}

/**
 * The whole of RTL support at the app level: set `dir` on <html>. Everything
 * below it uses logical properties, so there is no mirror stylesheet to keep in
 * sync (DESIGN.md §6).
 */
export function applyDocumentChrome(theme: ThemeChoice, locale: Locale): void {
  const root = document.documentElement;

  if (theme === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', theme);

  root.setAttribute('lang', locale);
  root.setAttribute('dir', isRtl(locale) ? 'rtl' : 'ltr');
}

interface UiState {
  theme: ThemeChoice;
  locale: Locale;
  /** The composer is a route-less modal reachable from anywhere (`G` / ⌘K). */
  composerOpen: boolean;
  /**
   * Who the composer should open with already chosen.
   *
   * Id plus display name, and nothing else: the composer resolves this to a real
   * `UserSummary` through the same search the picker uses, so there is one path to
   * a recipient and no way for a stale summary from another screen to end up in a
   * send. The name is carried only because it is what the search takes.
   */
  composerPrefill: { id: string; displayName: string } | null;
  commandOpen: boolean;
  /**
   * Whether the playful Persian overlay is applied.
   *
   * Mirrored here rather than read from react-query because `Providers` sits
   * ABOVE the query client and cannot call a hook that needs it. `AppShell`
   * syncs this from the admin setting once it is inside the provider tree.
   */
  playfulPersian: boolean;
  setTheme: (theme: ThemeChoice) => void;
  setLocale: (locale: Locale) => void;
  openComposer: (prefill?: { id: string; displayName: string }) => void;
  closeComposer: () => void;
  setCommandOpen: (open: boolean) => void;
  setPlayfulPersian: (on: boolean) => void;
}

export const useUiStore = create<UiState>((set) => ({
  theme: read<ThemeChoice>(STORAGE_KEYS.theme, ['light', 'dark', 'system'], DEFAULT_THEME),
  locale: read<Locale>(STORAGE_KEYS.locale, SUPPORTED_LOCALES, DEFAULT_LOCALE),
  composerOpen: false,
  composerPrefill: null,
  commandOpen: false,
  playfulPersian: false,

  setTheme: (theme) =>
    set((s) => {
      write(STORAGE_KEYS.theme, theme);
      applyDocumentChrome(theme, s.locale);
      return { theme };
    }),

  setLocale: (locale) =>
    set((s) => {
      write(STORAGE_KEYS.locale, locale);
      applyDocumentChrome(s.theme, locale);
      return { locale };
    }),

  openComposer: (prefill) => set({ composerOpen: true, composerPrefill: prefill ?? null }),
  // Clearing the prefill on close matters: without it, the next ⌘K composer would
  // silently reopen with whoever the celebrations rail last suggested.
  closeComposer: () => set({ composerOpen: false, composerPrefill: null }),
  setCommandOpen: (commandOpen) => set({ commandOpen }),
  setPlayfulPersian: (playfulPersian) => set({ playfulPersian }),
}));

/** Convenience selector — used in dozens of components for formatting. */
export const useLocale = (): Locale => useUiStore((s) => s.locale);
export const useDirection = (): 'rtl' | 'ltr' => (isRtl(useLocale()) ? 'rtl' : 'ltr');

/**
 * +1 in the reading direction, -1 against it. Coin flight, movement arrows,
 * progress fills and the sender->receiver connector all multiply by this, which
 * is what makes them direction-aware instead of mirrored.
 */
export const useReadingSign = (): 1 | -1 => (useDirection() === 'rtl' ? -1 : 1);
