import { useTranslation } from 'react-i18next';

import type { Panel } from '@/stores/session';

/**
 * The mark and the wordmark, plus the label of the panel you are currently in.
 *
 * The panel label is not decoration. Four people can be looking at this app with
 * four different navigations, and "which Kudora am I in" is the first question
 * anyone asks when a colleague describes a screen they cannot find.
 */
export function Brand({ panel, compact = false }: { panel: Panel; compact?: boolean }) {
  const { t } = useTranslation();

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
    </div>
  );
}
