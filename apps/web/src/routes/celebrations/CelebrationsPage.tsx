import { Link, useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';

import { Bidi } from '@/components/primitives/Bidi';
import { cn } from '@/lib/cn';
import { useLocale } from '@/stores/ui';
import { formatDate, numericFontClass } from '@/lib/format';
import { Avatar } from '@/components/Avatar';
import { PageHeader } from '@/components/primitives/PageHeader';
import { EmptyState } from '@/components/primitives/EmptyState';
import { FeedSkeleton } from '@/components/primitives/Skeleton';
import { linkButtonClass } from '@/components/primitives/Button';
import { useCelebrations } from '@/data/queries';
import type { Celebrant, CelebrationDay } from '@/data/types';

interface Row {
  key: string;
  person: Celebrant;
  occasion: string;
  date: string;
  today: boolean;
}

/**
 * Birthdays and work anniversaries, so they stop being the thing everyone
 * forgets.
 *
 * Today's rows are tinted and everything else is white — the only visual
 * hierarchy on the screen, because the only decision this page asks for is
 * "is there something I should say right now".
 *
 * Each row links into the give flow with the person already chosen. That link is
 * the entire point of the screen: a celebrations list that does not hand you a
 * message box is a calendar, and people already have one of those.
 */
export default function CelebrationsPage() {
  const { t } = useTranslation();
  const locale = useLocale();
  const location = useLocation();

  // HR sees the same list and the same dates; what it does not get is a button
  // that would post a recognition from a moderation seat.
  const canGive = location.pathname.startsWith('/app');

  const { data, isPending } = useCelebrations();

  const rows: Row[] = [];
  const collect = (day: CelebrationDay, today: boolean): void => {
    for (const person of day.birthdays) {
      rows.push({
        key: `${day.date}-b-${person.id}`,
        person,
        occasion: t('celebrations.birthday'),
        date: day.date,
        today,
      });
    }
    for (const entry of day.anniversaries) {
      rows.push({
        key: `${day.date}-a-${entry.user.id}`,
        person: entry.user,
        /*
         * `count`, not `years`. The key is pluralised (`anniversary_one` /
         * `anniversary_other`) and i18next selects the form from `count`
         * specifically — given anything else it finds no base key and renders
         * the literal string "celebrations.anniversary" on the page.
         */
        occasion: t('celebrations.anniversary', { count: entry.years }),
        date: day.date,
        today,
      });
    }
  };

  if (data) {
    collect(data.today, true);
    for (const day of data.upcoming) collect(day, false);
  }

  return (
    <div className="page-shell screen-enter max-w-[760px]">
      <PageHeader title={t('celebrations.title')} subtitle={t('celebrations.subtitle')} />

      <div className="mt-6">
        {isPending ? (
          <FeedSkeleton count={3} />
        ) : rows.length === 0 ? (
          <EmptyState icon="celebrations" title={t('celebrations.emptyTitle')} body={t('celebrations.emptyBody')} />
        ) : (
          <ul className="flex flex-col gap-2">
            {rows.map((row) => (
              <li
                key={row.key}
                className={cn(
                  'flex items-center gap-3.5 rounded-card border px-4 py-3',
                  row.today
                    ? 'border-accent-line bg-accent-soft'
                    : 'border-line bg-surface shadow-card',
                )}
              >
                <Avatar
                  user={{
                    id: row.person.id,
                    displayName: row.person.displayName,
                    avatarUrl: row.person.avatarUrl,
                    samAccountName: row.person.displayName,
                  }}
                  size={38}
                  decorative
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-md font-semibold text-ink"><Bidi>{row.person.displayName}</Bidi></p>
                  <p className="truncate text-sm text-muted">{row.occasion}</p>
                </div>

                <time
                  dateTime={row.date}
                  className={cn('shrink-0 text-sm text-muted-3', numericFontClass(locale))}
                >
                  {row.today ? t('celebrations.today') : formatDate(`${row.date}T12:00:00Z`, locale)}
                </time>

                {canGive && (
                  <Link
                    to={`/app/give?to=${row.person.id}`}
                    className={cn(linkButtonClass('secondary', 'sm'), 'shrink-0')}
                  >
                    {t('celebrations.sayIt')}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
