import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';

import { Bidi } from '@/components/primitives/Bidi';
import { Avatar } from '@/components/Avatar';
import { EmptyState } from '@/components/primitives/EmptyState';
import { Skeleton } from '@/components/primitives/Skeleton';
import { cn } from '@/lib/cn';
import { autoDir, formatNumber } from '@/lib/format';
import { usePeople } from '@/data/queries';
import { useLocale } from '@/stores/ui';
import type { UserSummary } from '@/data/types';

/**
 * Everybody who works here.
 *
 * ── Why a directory belongs in a recognition product ─────────────────────────
 *
 * The whole app assumes you already know whose name to type. That is true of
 * the six people you sit with and false of the other sixty-six, which is
 * precisely the group whose work goes unthanked — you cannot recognise somebody
 * you have never been introduced to. This screen is the introduction.
 *
 * It is a READ. There is no "give kudos" button on a row, deliberately: opening
 * somebody's profile shows you what they have been thanked for lately, and
 * sending from there is a better-informed thank-you than one fired from a grid
 * of faces. The shortcut would optimise for volume, and volume is not the point.
 *
 * Department filters come from the returned people rather than a separate
 * endpoint, so the filter can never offer a team that nobody in the list is on.
 */
export default function PeoplePage() {
  const { t } = useTranslation();
  const locale = useLocale();

  const [query, setQuery] = useState('');
  const [department, setDepartment] = useState('');
  const people = usePeople(query, department);

  /**
   * Built from an UNFILTERED read, so choosing a department does not empty the
   * list of departments you could switch to next.
   */
  const all = usePeople('', '');
  const departments = useMemo(() => {
    const seen = new Map<string, string>();
    for (const person of all.data ?? []) {
      if (person.department !== null) {
        seen.set(person.department.slug, person.department.name[locale] || person.department.name.en);
      }
    }
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1], locale));
  }, [all.data, locale]);

  const rows = people.data ?? [];

  return (
    <div className="page-shell screen-enter">
      <header>
        <h1 className="text-[26px] leading-8 font-bold tracking-[-0.03em] text-ink">
          {t('people.title')}
        </h1>
        <p className="mt-1.5 max-w-[62ch] text-md text-muted">{t('people.subtitle')}</p>
      </header>

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <input
          className="field min-w-[16rem] flex-1"
          value={query}
          dir={autoDir(query)}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('people.searchPlaceholder')}
          aria-label={t('people.searchPlaceholder')}
          type="search"
        />
        <select
          className="field w-auto"
          value={department}
          onChange={(event) => setDepartment(event.target.value)}
          aria-label={t('people.department')}
        >
          <option value="">{t('people.allDepartments')}</option>
          {departments.map(([slug, name]) => (
            <option key={slug} value={slug}>
              {name}
            </option>
          ))}
        </select>
      </div>

      <p className="mt-3 text-sm text-muted-2">
        {t('people.count', { count: rows.length, formatted: formatNumber(rows.length, locale) })}
      </p>

      {people.isPending ? (
        <div className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-[4.5rem]" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <EmptyState icon="search" className="mt-5" title={t('people.empty')} body={t('people.emptyBody')} />
      ) : (
        <ul className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((person) => (
            <PersonCard key={person.id} person={person} locale={locale} />
          ))}
        </ul>
      )}
    </div>
  );
}

function PersonCard({ person, locale }: { person: UserSummary; locale: 'en' | 'fa' }) {
  return (
    <li>
      <Link
        to={`/app/people/${person.id}`}
        className={cn(
          'flex items-center gap-3 rounded-panel border border-line bg-surface px-4 py-3',
          'transition-[border-color,box-shadow] duration-fast hover:border-line-strong hover:shadow-card',
        )}
      >
        <Avatar user={person} size={44} />
        <div className="min-w-0">
          <p className="truncate text-md font-semibold text-ink"><Bidi>{person.displayName}</Bidi></p>
          {/*
            Two isolated runs with a neutral separator between them. A Latin job
            title beside a Persian department is the exact case the bidi
            algorithm reorders — without the isolation the dot drifts to the far
            side and the two read as one scrambled phrase.
          */}
          <p className="truncate text-sm text-muted">
            {person.title !== null && <Bidi>{person.title}</Bidi>}
            {person.title !== null && person.department !== null && (
              <span aria-hidden="true"> · </span>
            )}
            {person.department !== null && (
              <Bidi>{person.department.name[locale] || person.department.name.en}</Bidi>
            )}
          </p>
        </div>
      </Link>
    </li>
  );
}
