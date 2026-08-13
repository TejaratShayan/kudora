import { useTranslation } from 'react-i18next';

import { CompanyLockup } from './CompanyMark';
import { cn } from '@/lib/cn';
import { numericFontClass } from '@/lib/format';
import { useLocale } from '@/stores/ui';

/**
 * Who made this, and which build you are looking at.
 *
 * ── Why the version is here and not in an About dialog ───────────────────────
 *
 * The first question on any bug report is "which version?", and the answer has
 * to be visible without knowing where to look. It is deliberately quiet — muted,
 * small, at the bottom — because it is reference information, not something
 * anybody reads twice. The commit appears only when CI supplied one, so a local
 * build shows a clean version rather than a dangling separator.
 *
 * The year is computed, not written. A hardcoded "2026" is wrong every January
 * and nobody notices until somebody outside the company sees it.
 */
export function SiteFooter({ className }: { className?: string }) {
  const { t } = useTranslation();
  const locale = useLocale();

  const version = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '';
  const commit = typeof __APP_COMMIT__ === 'string' ? __APP_COMMIT__ : '';

  return (
    <footer
      className={cn(
        'flex flex-wrap items-center justify-between gap-x-6 gap-y-3',
        'border-t border-line-soft px-1 pt-5 pb-2 text-xs text-muted-3',
        className,
      )}
    >
      <CompanyLockup />

      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span>{t('footer.copyright', { year: new Date().getFullYear() })}</span>
        {version !== '' && (
          <span className={cn('text-muted-4', numericFontClass(locale))} dir="ltr">
            v{version}
            {commit !== '' && ` · ${commit}`}
          </span>
        )}
      </span>
    </footer>
  );
}
