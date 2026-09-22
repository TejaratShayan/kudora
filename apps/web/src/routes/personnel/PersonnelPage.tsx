import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Avatar } from '@/components/Avatar';
import { Bidi, BidiBlock } from '@/components/primitives/Bidi';
import { Button } from '@/components/primitives/Button';
import { DateField } from '@/components/primitives/DateField';
import { EmptyState } from '@/components/primitives/EmptyState';
import { NavIcon } from '@/components/shell/NavIcon';
import { PageHeader } from '@/components/primitives/PageHeader';
import { Field, TextInput } from '@/components/primitives/form';
import { cn } from '@/lib/cn';
import { autoDir, formatDate, numericFontClass } from '@/lib/format';
import { toast } from '@/components/primitives/Toast';
import { useCorrectPerson, useDepartments, usePersonnel, useTeams } from '@/data/queries';
import { useDebounced } from '@/lib/hooks';
import { useLocale } from '@/stores/ui';
import { useSessionStore } from '@/stores/session';
import type { PersonnelQuery, PersonnelRow, Role } from '@/data/types';

/**
 * Everyone the directory has given us, and the four things HR may correct.
 *
 * ── Why every field shows two values ─────────────────────────────────────────
 *
 * Nothing here is written back to Active Directory — Kudora binds read-only. A
 * correction is stored BESIDE the directory value, and the nightly sync keeps
 * overwriting the directory column while the correction stands. So the question
 * an administrator actually has is never "what is this person's department"; it
 * is "is this what AD says, or something one of us typed, and is it safe to
 * clear". A screen showing only the effective value cannot answer that, so the
 * directory value is shown underneath whenever the two differ.
 *
 * ── The role ladder ──────────────────────────────────────────────────────────
 *
 * HR_ADMIN may grant EMPLOYEE, TEAM_LEAD and CAFE_OPERATOR. Only SUPER_ADMIN may
 * grant the two administrative roles, because an HR administrator who could
 * grant SUPER_ADMIN could grant it to themselves. The options are hidden here
 * for people who cannot use them — and hiding is only a courtesy. The rule is
 * enforced in personnel-admin.controller.ts, where it cannot be skipped.
 */

/** Mirrors HR_GRANTABLE on the server. Kept in sync by personnel-admin.test.ts. */
const HR_GRANTABLE: readonly Role[] = ['TEAM_LEAD', 'CAFE_OPERATOR'];
const ADMIN_GRANTABLE: readonly Role[] = ['TEAM_LEAD', 'CAFE_OPERATOR', 'HR_ADMIN', 'SUPER_ADMIN'];

export default function PersonnelPage() {
  const { t } = useTranslation();
  const locale = useLocale();
  const [query, setQuery] = useState('');
  // 300ms: long enough that a typed name is one request, short enough that the
  // list does not feel detached from the keyboard.
  const debounced = useDebounced(query, 300);
  /**
   * ACTIVE by default, matching the server. The list used to mix leavers in with
   * everybody else and had no way to say otherwise, so correcting a colleague's
   * record meant scrolling past people who had left.
   */
  const [status, setStatus] = useState<NonNullable<PersonnelQuery['status']>>('active');
  const [department, setDepartment] = useState('');
  const personnel = usePersonnel({ q: debounced, status, department });
  const departments = useDepartments();
  const [editing, setEditing] = useState<string | null>(null);

  const session = useSessionStore((s) => s.session);
  const isSuperAdmin = session?.user.roles.includes('SUPER_ADMIN') === true;
  const grantable = isSuperAdmin ? ADMIN_GRANTABLE : HR_GRANTABLE;

  const rows = personnel.data?.items ?? [];

  return (
    <div className="page-shell screen-enter max-w-[980px]">
      <PageHeader title={t('personnel.title')} subtitle={t('personnel.subtitle')} />

      <div className="mt-5 flex flex-wrap items-end gap-3">
        <Field label={t('personnel.search')} className="min-w-[240px] flex-1">
          <TextInput value={query} onChange={setQuery} placeholder={t('personnel.searchHint')} />
        </Field>

        <Field label={t('personnel.status')} className="w-[160px]">
          <select
            className="field w-full px-2 py-2.5"
            value={status}
            onChange={(event) =>
              setStatus(event.target.value as NonNullable<PersonnelQuery['status']>)
            }
          >
            <option value="active">{t('personnel.statusActive')}</option>
            <option value="inactive">{t('personnel.statusInactive')}</option>
            <option value="all">{t('personnel.statusAll')}</option>
          </select>
        </Field>

        <Field label={t('personnel.department')} className="w-[200px]">
          <select
            className="field w-full px-2 py-2.5"
            value={department}
            onChange={(event) => setDepartment(event.target.value)}
          >
            <option value="">{t('personnel.departmentAny')}</option>
            {(departments.data ?? []).map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name[locale] ?? entry.slug}
              </option>
            ))}
            {/*
              Its own option, because "no department" is the answer for anybody
              AD places nowhere — 42% of this directory at last count — and they
              are exactly the people an administrator is looking for when they
              come here to fix one.
            */}
            <option value="none">{t('personnel.departmentNone2')}</option>
          </select>
        </Field>
      </div>

      {rows.length === 0 ? (
        <EmptyState
          className="mt-6"
          title={personnel.isPending ? t('common.loading') : t('personnel.none')}
          body={personnel.isPending ? '' : t('personnel.noneHint')}
        />
      ) : (
        <ul className="mt-5 flex flex-col gap-2">
          {rows.map((person) => (
            <PersonRow
              key={person.id}
              person={person}
              grantable={grantable}
              open={editing === person.id}
              onToggle={() => setEditing(editing === person.id ? null : person.id)}
            />
          ))}
        </ul>
      )}

      {personnel.data?.nextCursor !== null && personnel.data !== undefined && (
        <p className="mt-4 text-sm text-muted-2">{t('personnel.more')}</p>
      )}
    </div>
  );
}

function PersonRow({
  person,
  grantable,
  open,
  onToggle,
}: {
  person: PersonnelRow;
  grantable: readonly Role[];
  open: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const locale = useLocale();
  const mono = numericFontClass(locale);

  return (
    <li className="card px-4.5 py-3.5">
      <div className="flex flex-wrap items-center gap-3">
        <Avatar user={{ ...person, avatarUrl: person.avatarUrl }} size={38} decorative />

        <div className="min-w-0 flex-1">
          <BidiBlock className="truncate text-md font-semibold text-ink">
            {person.displayName}
          </BidiBlock>
          <p className="truncate text-sm text-muted-2">
            <bdi>{person.samAccountName}</bdi>
            {person.employeeId !== null && (
              <>
                {' · '}
                <bdi className={mono}>{person.employeeId}</bdi>
              </>
            )}
            {person.title !== null && <> · <Bidi>{person.title}</Bidi></>}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {person.department !== null && (
            <Pill overridden={person.departmentIsOverridden}>
              <Bidi>{person.department.name[locale] ?? person.department.slug}</Bidi>
            </Pill>
          )}
          {/*
            AD said something the resolver could not place. Shown rather than
            dropped: an empty cell reads as "no department", and the difference
            between that and "Logistics, which we have no department for" is the
            difference between nothing to do and one alias to add.
          */}
          {person.department === null && person.departmentRaw !== null && (
            <Pill tone="warn">
              <Bidi>{person.departmentRaw}</Bidi> · {t('personnel.departmentUnmapped')}
            </Pill>
          )}
          {/* Always "overridden" styling: a team can only ever have been set here. */}
          {person.team !== null && (
            <Pill overridden>
              <Bidi>{person.team}</Bidi>
            </Pill>
          )}
          {person.roles
            .filter((role) => role !== 'EMPLOYEE')
            .map((role) => (
              <Pill key={role} overridden={person.grantedRoles.includes(role)}>
                {t(`personnel.role.${role}`)}
              </Pill>
            ))}
          {!person.isActive && <Pill tone="danger">{t('personnel.inactive')}</Pill>}
          {/*
            What the DIRECTORY says about employment, which is not what decides
            access here. Shown only when it disagrees with the account — an
            enabled account marked Inactive in AD is the interesting case, and
            fifteen people are in it. Agreement needs no pill.
          */}
          {person.employmentStatus !== null &&
            person.employmentStatus !== 'Active' &&
            person.isActive && (
              <Pill tone="warn">
                <Bidi>{person.employmentStatus}</Bidi>
              </Pill>
            )}
        </div>

        {/*
          The two dates ON THE ROW, not only inside the form.
          
          They were editable and invisible: after saving a birthday the row
          looked identical, so the only way to see whether it had worked was to
          reopen the form — which, until the value was sliced to a calendar day,
          reopened on today. Two ways of not being able to tell, stacked.
        */}
        <dl className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-2">
          <div className="flex items-center gap-1.5">
            <dt>{t('personnel.birthday')}</dt>
            <dd className={cn(mono, person.birthdayIsOverridden && 'text-accent-strong')}>
              <bdi>{person.birthday === null ? '—' : formatDate(person.birthday, locale)}</bdi>
            </dd>
          </div>
          <div className="flex items-center gap-1.5">
            <dt>{t('personnel.joinedAt')}</dt>
            <dd className={cn(mono, person.joinedAtIsOverridden && 'text-accent-strong')}>
              <bdi>{formatDate(person.joinedAt, locale)}</bdi>
            </dd>
          </div>
        </dl>

        {/*
          A drawn × while open, not the word "close".
          
          The form has unsaved fields in it, and the way out of an edit should
          look like abandoning it rather than like another action of the same
          weight as "Correct". The label is on aria-label so a screen reader gets
          the whole sentence instead of a glyph.
        */}
        {open ? (
          <button
            type="button"
            aria-label={t('personnel.cancel')}
            aria-expanded
            onClick={onToggle}
            className="pressable grid size-9 shrink-0 place-items-center rounded-control border border-line-input text-muted hover:border-danger hover:text-danger"
          >
            <NavIcon name="close" size={14} />
          </button>
        ) : (
          <Button variant="ghost" onClick={onToggle} aria-expanded={false}>
            {t('personnel.correct')}
          </Button>
        )}
      </div>

      {open && (
        /*
         * Keyed on the SERVER's values, so a successful save remounts the form
         * with what was actually stored. Without it the draft state outlives the
         * mutation and the screen keeps showing what you typed rather than what
         * came back — indistinguishable from a save that did nothing.
         */
        <CorrectionForm
          key={`${person.id}:${person.birthday ?? ''}:${person.joinedAt}:${person.grantedRoles.join()}:${person.department?.id ?? ''}:${person.team ?? ''}`}
          person={person}
          grantable={grantable}
        />
      )}
    </li>
  );
}

/**
 * A pill, and whether the thing in it came from us or from the directory.
 *
 * The accent border is the whole signal: it means "somebody here typed this",
 * which is exactly the set of values an administrator can undo.
 */
function Pill({
  children,
  overridden = false,
  tone,
}: {
  children: React.ReactNode;
  overridden?: boolean;
  tone?: 'danger' | 'warn';
}) {
  return (
    <span
      className={cn(
        'rounded-pill border px-2.5 py-0.5 text-xs',
        tone === 'danger'
          ? 'border-danger-line bg-danger-soft text-danger'
          : tone === 'warn'
            ? 'border-warn-line bg-warn-soft text-warn'
            : overridden
            ? 'border-accent bg-accent-soft text-accent-strong'
            : 'border-line-input bg-surface text-muted-2',
      )}
    >
      {children}
    </span>
  );
}

function CorrectionForm({
  person,
  grantable,
}: {
  person: PersonnelRow;
  grantable: readonly Role[];
}) {
  const { t } = useTranslation();
  const locale = useLocale();
  const correct = useCorrectPerson();

  const departments = useDepartments();
  const teams = useTeams();
  const [roles, setRoles] = useState<Role[]>(person.grantedRoles);
  const [reason, setReason] = useState('');
  /** '' means "no correction" — the directory's value stands. */
  const [departmentId, setDepartmentId] = useState(
    person.departmentIsOverridden ? (person.department?.id ?? '') : '',
  );
  const [team, setTeam] = useState(person.team ?? '');
  const [birthday, setBirthday] = useState((person.birthday ?? '').slice(0, 10));
  const [joinedAt, setJoinedAt] = useState(person.joinedAt.slice(0, 10));

  const rolesChanged =
    roles.length !== person.grantedRoles.length ||
    roles.some((role) => !person.grantedRoles.includes(role));

  function save(): void {
    correct.mutate(
      {
        id: person.id,
        ...(rolesChanged ? { roles: { roles, reason: reason.trim() } } : {}),
        // Sent only when it differs from what is stored, so opening the form and
        // saving a date does not also rewrite a department nobody touched.
        ...(departmentId === (person.departmentIsOverridden ? (person.department?.id ?? '') : '')
          ? {}
          : { departmentId: departmentId === '' ? null : departmentId }),
        ...(team.trim() === (person.team ?? '')
          ? {}
          : { team: team.trim() === '' ? null : team.trim() }),
        // Compared on the DAY at both ends. `person.birthday` is a full instant
        // off the wire, so comparing it raw made every save look like a change
        // and every unchanged field get written.
        ...((person.birthday ?? '').slice(0, 10) === birthday
          ? {}
          : { birthday: birthday === '' ? null : birthday }),
        ...(person.joinedAt.slice(0, 10) === joinedAt ? {} : { joinedAt }),
      },
      {
        onSuccess: () => toast(t('personnel.saved'), { tone: 'accent' }),
        onError: (error: unknown) =>
          toast(error instanceof Error ? error.message : t('personnel.saveFailed')),
      },
    );
  }

  // A role change without a reason is the one thing that cannot be saved: the
  // reason is what somebody reads months later deciding whether it still applies.
  const blocked = rolesChanged && reason.trim().length < 3;

  return (
    <div className="mt-4 border-t border-line-soft pt-4">
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <p className="label-caps mb-2">{t('personnel.roles')}</p>
          <div className="flex flex-wrap gap-1.5">
            {grantable.map((role) => {
              const on = roles.includes(role);
              return (
                <button
                  key={role}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setRoles(on ? roles.filter((r) => r !== role) : [...roles, role])}
                  className={cn(
                    'pressable rounded-pill border px-3 py-1 text-sm',
                    on
                      ? 'border-accent bg-accent-soft text-accent-strong'
                      : 'border-line-input bg-surface text-muted-2 hover:border-accent',
                  )}
                >
                  {t(`personnel.role.${role}`)}
                </button>
              );
            })}
          </div>
          <p className="mt-2 max-w-[46ch] text-xs text-muted-2">{t('personnel.rolesHint')}</p>

          {rolesChanged && (
            <div className="mt-3">
              <Field label={t('personnel.reason')} hint={t('personnel.reasonHint')}>
                <TextInput value={reason} onChange={setReason} />
              </Field>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-3">
          {/*
            A CORRECTION, and the control says so. The empty option is not "no
            department" — it clears the override and lets AD's answer stand
            again, which is a different request and the only one this field can
            express. The directory's own value is named in the option text so
            choosing it is an informed choice rather than a blank.
          */}
          <Field label={t('personnel.department')} hint={t('personnel.departmentHint')}>
            <select
              className="field w-full px-2 py-2.5"
              value={departmentId}
              onChange={(event) => setDepartmentId(event.target.value)}
            >
              <option value="">
                {person.departmentDirectory === null
                  ? t('personnel.departmentNone')
                  : t('personnel.departmentFromDirectory', {
                      name:
                        person.departmentDirectory.name[locale] ??
                        person.departmentDirectory.slug,
                    })}
              </option>
              {(departments.data ?? []).map((department) => (
                <option key={department.id} value={department.id}>
                  {department.name[locale] ?? department.slug}
                </option>
              ))}
            </select>
          </Field>

          {/*
            Free text with a datalist rather than a select, because the list of
            teams is not curated anywhere — there is no Team table and no
            directory attribute to build one from. A select could only offer what
            already exists, which makes the first person on a new team
            unrecordable. Suggestions get the reuse without the dead end.
          */}
          <Field label={t('personnel.team')} hint={t('personnel.teamHint')}>
            <input
              type="text"
              className="field w-full px-2.5 py-2.5"
              value={team}
              dir={autoDir(team)}
              list={`teams-${person.id}`}
              placeholder={t('personnel.teamPlaceholder')}
              onChange={(event) => setTeam(event.target.value)}
            />
            <datalist id={`teams-${person.id}`}>
              {(teams.data ?? []).map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </Field>

          <Field label={t('personnel.birthday')}>
            <DateField value={birthday} onChange={setBirthday} maxYear={new Date().getFullYear()} />
          </Field>
          {person.birthdayIsOverridden && person.birthdayDirectory !== null && (
            <Directory value={formatDate(person.birthdayDirectory, locale)} />
          )}

          <Field label={t('personnel.joinedAt')} hint={t('personnel.joinedAtHint')}>
            <DateField value={joinedAt} onChange={setJoinedAt} />
          </Field>
          {person.joinedAtIsOverridden && (
            <Directory value={formatDate(person.joinedAtDirectory, locale)} />
          )}
        </div>
      </div>

      <div className="mt-4 flex items-center gap-2">
        <Button variant="primary" disabled={blocked || correct.isPending} onClick={save}>
          {t('common.save')}
        </Button>
        {blocked && <span className="text-xs text-muted-2">{t('personnel.reasonRequired')}</span>}
      </div>
    </div>
  );
}

/** What AD says, for a field somebody here has overridden. */
function Directory({ value }: { value: string }) {
  const { t } = useTranslation();
  return (
    <p className="-mt-1 text-xs text-muted-3">
      {t('personnel.directoryValue')} <bdi>{value}</bdi>
    </p>
  );
}
