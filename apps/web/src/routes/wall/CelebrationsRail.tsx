import { useTranslation } from 'react-i18next';

import { Card } from '@/components/primitives/Card';
import { Avatar } from '@/components/Avatar';
import { Skeleton } from '@/components/primitives/Skeleton';
import { useCelebrations } from '@/data/queries';
import { useLocale, useUiStore } from '@/stores/ui';
import type { CelebrationDay, Celebrant } from '@/data/types';

/**
 * Birthdays and work anniversaries (feature 8).
 *
 * THIS RAIL IS A PROMPT, NOT AN ANNOUNCEMENT. The grant has already been paid by the
 * time anything appears here; what this is for is the two seconds in which somebody
 * decides to write a message. So every name is a button that opens the composer with
 * that person already chosen — the gap between "oh, it's Nima's birthday" and having
 * a message half-written is the whole design.
 *
 * BLUSH, NOT MARIGOLD. Celebration is blush in this palette (DESIGN.md §1); marigold
 * means the giving wallet and jade means earned. A birthday card in marigold would
 * read as "this costs you something".
 *
 * WHAT IS DELIBERATELY ABSENT: anyone who turned their birthday off. They are gone
 * from the payload entirely, including from their own view — a card only they can
 * see is still a card they asked not to have. Their gift is paid regardless.
 */
export function CelebrationsRail() {
  const { t } = useTranslation();
  const { data, isPending } = useCelebrations();

  if (isPending) return <Skeleton className="h-28 w-full rounded-card" />;

  const today = data?.today;
  const upcoming = data?.upcoming ?? [];

  const todayCount = (today?.birthdays.length ?? 0) + (today?.anniversaries.length ?? 0);
  const upcomingCount = upcoming.reduce(
    (sum, day) => sum + day.birthdays.length + day.anniversaries.length,
    0,
  );

  // Nothing at all, for a fortnight. Said once, plainly, in one card — rather than
  // two cards each announcing their own emptiness.
  if (todayCount === 0 && upcomingCount === 0) {
    return (
      <Card className="p-4">
        <h2 className="text-text text-sm font-semibold">{t('celebrations.title')}</h2>
        <p className="text-text-faint mt-2 text-sm">{t('celebrations.noneAtAll')}</p>
      </Card>
    );
  }

  return (
    <Card className="p-4">
      <h2 className="text-text text-sm font-semibold">{t('celebrations.title')}</h2>

      {todayCount > 0 ? (
        <>
          <p className="text-text-muted mt-2 text-xs font-medium">{t('celebrations.today')}</p>
          <DayEntries day={today} emphasise />
        </>
      ) : (
        <p className="text-text-faint mt-2 text-sm">{t('celebrations.nobodyToday')}</p>
      )}

      {upcomingCount > 0 && (
        <>
          <p className="text-text-muted mt-4 text-xs font-medium">{t('celebrations.soon')}</p>
          {upcoming.map((day) => (
            <DayEntries key={day.date} day={day} />
          ))}
        </>
      )}
    </Card>
  );
}

function DayEntries({ day, emphasise = false }: { day: CelebrationDay | undefined; emphasise?: boolean }) {
  const { t } = useTranslation();
  const locale = useLocale();

  if (!day) return null;

  return (
    <ul className="mt-2 space-y-2">
      {day.birthdays.map((person) => (
        <Entry
          key={`b-${person.id}`}
          person={person}
          emphasise={emphasise}
          note={
            emphasise
              ? t('celebrations.birthdayToday')
              : t('celebrations.birthdayOn', { when: weekday(day.date, locale) })
          }
        />
      ))}

      {day.anniversaries.map(({ user, years }) => (
        <Entry
          key={`a-${user.id}`}
          person={user}
          emphasise={emphasise}
          note={
            emphasise
              ? t('celebrations.anniversaryToday', { count: years })
              : t('celebrations.anniversaryOn', {
                  count: years,
                  when: weekday(day.date, locale),
                })
          }
          // A fifth or tenth year is a different kind of occasion from a second.
          milestone={years % 5 === 0}
        />
      ))}
    </ul>
  );
}

function Entry({
  person,
  note,
  emphasise,
  milestone = false,
}: {
  person: Celebrant;
  note: string;
  emphasise: boolean;
  milestone?: boolean;
}) {
  const { t } = useTranslation();
  const openComposer = useUiStore((s) => s.openComposer);

  return (
    <li>
      <button
        type="button"
        className="hover:bg-sunken -mx-2 flex w-full items-center gap-2 rounded-chip px-2 py-1.5 text-start transition-colors"
        // The rail's entire job: turn noticing into writing, in one click.
        onClick={() => openComposer({ id: person.id, displayName: person.displayName })}
        aria-label={t('celebrations.thank', { name: person.displayName })}
      >
        <Avatar
          // `Celebrant` is deliberately narrower than `UserSummary` — this is a
          // list everybody can read — so the initials fallback is given the
          // display name to work from rather than a login it does not have.
          user={{ ...person, samAccountName: person.displayName }}
          size={emphasise ? 32 : 24}
          decorative
        />

        <span className="min-w-0 flex-1">
          <span className="text-text block truncate text-sm">{person.displayName}</span>
          <span
            className={
              milestone && emphasise
                ? 'text-blush-ink block truncate text-xs font-medium'
                : 'text-text-faint block truncate text-xs'
            }
          >
            {note}
          </span>
        </span>
      </button>
    </li>
  );
}

/**
 * "Tuesday" from a `YYYY-MM-DD` calendar date.
 *
 * Parsed as UTC noon rather than with `new Date('2026-08-11')` at midnight: the
 * string is a calendar date in COMPANY time, and a midnight UTC instant lands on the
 * previous day for any viewer west of the meridian. Noon has eleven hours of slack
 * in both directions, which covers every real timezone.
 */
function weekday(date: string, locale: string): string {
  const [year, month, day] = date.split('-').map(Number);

  // BOTH checks are load-bearing, for different reasons. The `undefined` half is
  // what TypeScript needs to narrow a short array. The `isFinite` half is what
  // catches 'not-a-date', which splits into three parts that all map to NaN — those
  // sail past an undefined check and then make `Intl.format` throw
  // `RangeError: Invalid time value`, taking the wall's whole sidebar down over a
  // malformed string in decoration.
  if (year === undefined || month === undefined || day === undefined) return date;
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return date;

  return new Intl.DateTimeFormat(locale === 'fa' ? 'fa-IR' : 'en-US', {
    weekday: 'long',
  }).format(new Date(Date.UTC(year, month - 1, day, 12)));
}

/** Exported for the tests; the component uses it directly. */
export { weekday as weekdayOf };
