import { useTranslation } from 'react-i18next';

import { useSessionStore } from '@/stores/session';
import type { Panel } from '@/stores/session';

/**
 * The mark and the wordmark, plus the label of the panel you are currently in.
 *
 * The panel label is not decoration. Four people can be looking at this app with
 * four different navigations, and "which Kudora am I in" is the first question
 * anyone asks when a colleague describes a screen they cannot find.
 */
export function Brand({
  panel,
  compact = false,
  /** The sidebar shows sign-out here; the mobile bar already has its own. */
  withSignOut = false,
}: {
  panel: Panel;
  compact?: boolean;
  withSignOut?: boolean;
}) {
  const { t } = useTranslation();
  const logout = useSessionStore((s) => s.logout);

  return (
    <div className="flex items-center gap-2.5">
      {/*
       * The real mark, not a letter in a green box.
       *
       * The app icon rather than the bare glyph, because it carries its own
       * ground: the mark is white-on-purple and would vanish against the light
       * sidebar, while a themed pair would need swapping on every scheme change.
       * One asset, correct in both.
       *
       * WCAG 1.4.3 exempts logotypes from contrast, which is why the brand's own
       * purple and gold are used here and nowhere else in the interface.
       */}
      <img
        src="/brand/kudora-icon-1024.svg"
        alt=""
        aria-hidden="true"
        width={26}
        height={26}
        className="shrink-0 rounded-lg"
      />
      <span className="min-w-0">
        <span className="block truncate text-[16px] font-bold tracking-[-0.02em] text-ink">
          {t('brand.name')}
        </span>
        {!compact && (
          <span className="block truncate text-2xs font-semibold tracking-[0.04em] text-muted-3">
            {t(`panel.${panel}`)}
          </span>
        )}
      </span>

      {withSignOut && (
        <button
          type="button"
          onClick={() => void logout()}
          title={t('auth.signOut')}
          aria-label={t('auth.signOut')}
          /*
           * Icon-only, and therefore labelled twice: `aria-label` for screen
           * readers and `title` for the sighted person who does not recognise
           * the glyph. A power symbol is only obvious once you already know what
           * it does here.
           *
           * `ms-auto` pushes it to the far edge in both directions — the trailing
           * corner in LTR, the leading one in RTL — without a direction check.
           */
          className="pressable ms-auto grid size-8 shrink-0 place-items-center rounded-control text-muted-3 transition-colors hover:bg-surface hover:text-danger"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none">
            {/* The IEC power glyph: a broken ring with a vertical bar. */}
            <path
              d="M8 2v5"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
            />
            <path
              d="M4.9 4.4a4.6 4.6 0 1 0 6.2 0"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
            />
          </svg>
        </button>
      )}
    </div>
  );
}
