import { useTranslation } from 'react-i18next';

import { Card } from '@/components/primitives/Card';
import { Button } from '@/components/primitives/Button';
import { Amount } from '@/components/primitives/Amount';
import { Skeleton } from '@/components/primitives/Skeleton';
import { useMe } from '@/data/queries';
import { useUiStore } from '@/stores/ui';
import { daysUntil } from '@/lib/format';

/**
 * The nudge rail.
 *
 * The only place in the app that actively asks you to spend, and it earns that
 * by being specific: it says how much you have AND how long you have it for,
 * because the allowance expiring is the entire reason to act today rather than
 * on the 30th.
 *
 * It is `<aside>` and it is last in the DOM, after the feed — a screen-reader
 * user reaches the messages before the prompt to write one.
 */
export function NudgesRail() {
  const { t } = useTranslation();
  const { data: me, isPending } = useMe();
  const openComposer = useUiStore((s) => s.openComposer);

  return (
    <aside className="hidden xl:block" aria-label={t('nudges.title')}>
      <div className="sticky top-24 flex flex-col gap-4">
        <Card className="p-4">
          {isPending || !me ? (
            <Skeleton className="h-24 w-full rounded-card" />
          ) : (
            <>
              <h2 className="text-sm font-semibold text-text">{t('nudges.title')}</h2>

              <p className="mt-2 text-sm text-text-muted">
                <Amount value={me.wallet.givingBalance} tone="giving" animate />{' '}
                {t('common.and')}{' '}
                <span className="font-medium text-text">
                  {t('wallet.daysLeft', { count: daysUntil(me.period.closesAt) })}
                </span>
              </p>

              <p className="mt-1 text-xs text-text-faint">{t('wallet.expiresNote')}</p>

              <Button variant="primary" size="sm" block className="mt-3" onClick={openComposer}>
                {t('nudges.give')}
              </Button>
            </>
          )}
        </Card>

        <Card className="p-4">
          <h2 className="text-sm font-semibold text-text">{t('nudges.birthdays')}</h2>
          <p className="mt-2 text-sm text-text-faint">{t('nudges.nobodyToday')}</p>
        </Card>

        <Card className="p-4">
          <h2 className="text-sm font-semibold text-text">{t('nudges.anniversaries')}</h2>
          <p className="mt-2 text-sm text-text-faint">{t('nudges.nobodyToday')}</p>
        </Card>
      </div>
    </aside>
  );
}
