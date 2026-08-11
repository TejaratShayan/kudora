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
      <span
        aria-hidden="true"
        /*
         * The brand green, not `accent-strong`, and this is the one place that
         * is correct. WCAG 1.4.3 exempts logotypes from contrast, the glyph is
         * `aria-hidden`, and the wordmark beside it carries the name in ink —
         * so the mark is free to be the actual brand colour rather than the
         * darkened one that exists for text.
         */
        className="grid size-6.5 shrink-0 place-items-center rounded-lg bg-accent text-md font-extrabold text-on-accent"
      >
        K
      </span>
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
