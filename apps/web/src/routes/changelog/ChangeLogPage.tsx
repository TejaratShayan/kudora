import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Avatar } from '@/components/Avatar';
import { Bidi } from '@/components/primitives/Bidi';
import { Button } from '@/components/primitives/Button';
import { DateField } from '@/components/primitives/DateField';
import { EmptyState } from '@/components/primitives/EmptyState';
import { FeedSkeleton } from '@/components/primitives/Skeleton';
import { NavIcon } from '@/components/shell/NavIcon';
import { PageHeader } from '@/components/primitives/PageHeader';
import { Pill, Select } from '@/components/primitives/form';
import { cn } from '@/lib/cn';
import { formatDateTime, formatRelativeTime, numericFontClass } from '@/lib/format';
import { useAuditActions, useAuditLog } from '@/data/queries';
import { useLocale } from '@/stores/ui';
import type { AuditFilters, AuditRow } from '@/data/types';

/**
 * The change log.
 *
 * ── Why this screen exists ───────────────────────────────────────────────────
 *
 * `AuditLog` has been written to since the first commit and read by nothing. Every
 * allowance edit, every role grant, every approved payout and every suspension
 * went into a table with no reader — which is the same shape of bug as the
 * notification rows nothing displayed: a feature complete on one side of the
 * wire and absent on the other.
 *
 * ── It is a story, not a table ───────────────────────────────────────────────
 *
 * The temptation with an audit trail is a grid of columns — action, entity,
 * actor, timestamp, JSON. That is a dump of the table, and the question people
 * actually bring here is "what changed, who did it, and what was it before".
 * So each row is a sentence, and the `before`/`after` payloads are rendered as a
 * FIELD-LEVEL DIFF rather than two JSON blobs: `allowance 100 → 120`. The two
 * numbers side by side are the entire reason the writers record both.
 *
 * ── The rows with no actor are the interesting ones ──────────────────────────
 *
 * A failed sign-in has no authenticated actor and its username may belong to
 * nobody at all. Those rows are styled as a distinct, quieter kind of event
 * rather than filtered out or shown with a blank avatar — a burst of them
 * against accounts that do not exist is the signal this screen is for.
 */

/** The prefix groups, in the order an administrator would look for them. */
const GROUPS = ['admin.', 'auth.', 'settlement.', 'directory.', 'people.', 'recognition.', 'cafe.'] as const;

/** Dots in an action would be read as nesting by i18next's key separator. */
const labelKey = (action: string): string => `audit.action.${action.replaceAll('.', '_')}`;

/**
 * Which glyph an action gets, by prefix.
 *
 * By subsystem rather than per action: fifty glyphs would be fifty things to
 * learn, and the useful distinction when scanning a page is "this is money" or
 * "this is a sign-in", not which of the four payout states it was.
 */
function glyphFor(action: string): string {
  if (action.startsWith('settlement.')) return 'payouts';
  if (action.startsWith('auth.')) return 'access';
  if (action.startsWith('directory.')) return 'people';
  if (action.startsWith('cafe.')) return 'cafe';
  if (action.startsWith('recognition.')) return 'wall';
  if (action.startsWith('redemption.') || action.includes('.redemption.')) return 'queue';
  if (action.includes('.reward.')) return 'catalogue';
  if (action.includes('.vendor.')) return 'vendors';
  if (action.includes('.survey.')) return 'surveys';
  if (action.includes('.tag.')) return 'labels';
  if (action.includes('.allowance')) return 'allowances';
  if (action.includes('.user.')) return 'access';
  return 'settings';
}

/** Money leaves the company down this path; it gets a colour, once. */
const isMoney = (action: string): boolean =>
  action.startsWith('settlement.') || action.includes('.allowance') || action === 'people.dates.changed';

export default function ChangeLogPage() {
  const { t } = useTranslation();

  const [group, setGroup] = useState<string>('');
  const [action, setAction] = useState<string>('');
  const [from, setFrom] = useState<string>('');
  const [to, setTo] = useState<string>('');
  const [open, setOpen] = useState<string | null>(null);

  const catalogue = useAuditActions();

  // An exact action wins over its group: picking one narrows the query rather
  // than adding a second, contradictory condition the server has to reconcile.
  const filters: AuditFilters = useMemo(
    () => ({
      ...(action !== '' ? { action } : group !== '' ? { action: group } : {}),
      ...(from === '' ? {} : { from }),
      ...(to === '' ? {} : { to }),
    }),
    [action, group, from, to],
  );

  const log = useAuditLog(filters);
  const rows = useMemo(() => (log.data?.pages ?? []).flatMap((page) => page.rows), [log.data]);

  const actionsInGroup = useMemo(() => {
    const all = (catalogue.data ?? []).flatMap((g) => g.actions);
    return group === '' ? all : all.filter((a) => a.startsWith(group));
  }, [catalogue.data, group]);

  const filtered = group !== '' || action !== '' || from !== '' || to !== '';

  function clear(): void {
    setGroup('');
    setAction('');
    setFrom('');
    setTo('');
  }

  return (
    <div className="grid gap-6">
      <PageHeader title={t('changelog.title')} subtitle={t('changelog.subtitle')} />

      {/* ── Filters ───────────────────────────────────────────────────────── */}
      <div className="card flex flex-wrap items-end gap-3 px-4.5 py-4">
        <label className="flex min-w-[11rem] flex-1 flex-col gap-1.5">
          <span className="label-caps">{t('changelog.area')}</span>
          <Select
            value={group}
            onChange={(next) => {
              setGroup(next);
              // A specific action from the old group would contradict the new
              // one and silently return nothing.
              setAction('');
            }}
            options={[
              { value: '', label: t('changelog.allAreas') },
              ...GROUPS.map((g) => ({ value: g, label: t(`changelog.group.${g.slice(0, -1)}`) })),
            ]}
          />
        </label>

        <label className="flex min-w-[14rem] flex-[2] flex-col gap-1.5">
          <span className="label-caps">{t('changelog.action')}</span>
          <Select
            value={action}
            onChange={setAction}
            options={[
              { value: '', label: t('changelog.allActions') },
              ...actionsInGroup.map((a) => ({ value: a, label: t(labelKey(a), { defaultValue: a }) })),
            ]}
          />
        </label>

        {/*
          `DateField`, not `<input type="date">`. The native control renders
          whichever calendar the browser and OS agree on, which here means a
          Gregorian date under a Persian label — the exact reason that component
          exists. A date range on an audit trail is no more exempt than a
          birthday.
        */}
        <div className="flex flex-col gap-1.5">
          <span className="label-caps">{t('changelog.from')}</span>
          <DateField value={from} onChange={setFrom} />
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="label-caps">{t('changelog.to')}</span>
          <DateField value={to} onChange={setTo} />
        </div>

        {filtered && (
          <Button size="sm" variant="ghost" onClick={clear}>
            {t('changelog.clear')}
          </Button>
        )}
      </div>

      {/* ── The trail ─────────────────────────────────────────────────────── */}
      {log.isPending ? (
        <FeedSkeleton />
      ) : log.isError ? (
        <EmptyState
          icon="alert"
          tone="alert"
          title={t('changelog.errorTitle')}
          body={t('changelog.errorBody')}
          actionLabel={t('common.retry')}
          onAction={() => void log.refetch()}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          icon="changelog"
          title={t('changelog.emptyTitle')}
          body={filtered ? t('changelog.emptyFiltered') : t('changelog.emptyBody')}
          {...(filtered ? { actionLabel: t('changelog.clear'), onAction: clear } : {})}
        />
      ) : (
        <>
          <ol className="grid gap-2">
            {rows.map((row) => (
              <LogRow
                key={row.id}
                row={row}
                expanded={open === row.id}
                onToggle={() => setOpen(open === row.id ? null : row.id)}
              />
            ))}
          </ol>

          {log.hasNextPage && (
            <div className="flex justify-center">
              <Button
                size="md"
                disabled={log.isFetchingNextPage}
                onClick={() => void log.fetchNextPage()}
              >
                {log.isFetchingNextPage ? t('common.loading') : t('changelog.more')}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Exported for the render test: the row is where every decision above lands. */
export function LogRow({
  row,
  expanded,
  onToggle,
}: {
  row: AuditRow;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const locale = useLocale();
  const mono = numericFontClass(locale);

  const subject = row.entityLabel ?? (row.entityId === null ? null : shortId(row.entityId));
  const changes = useMemo(() => diff(row.before, row.after), [row.before, row.after]);
  const detailId = `audit-detail-${row.id}`;

  return (
    <li className={cn('card px-4.5 py-3.5', isMoney(row.action) && 'border-warn-line')}>
      <div className="flex items-start gap-3">
        <span
          className={cn(
            'mt-0.5 grid size-8 shrink-0 place-items-center rounded-full',
            row.actor === null ? 'bg-sunken text-muted-2' : 'bg-accent-soft text-accent-strong',
          )}
        >
          <NavIcon name={glyphFor(row.action)} size={17} />
        </span>

        <div className="min-w-0 flex-1">
          <p className="text-md text-ink">
            <span className="font-semibold">{t(labelKey(row.action), { defaultValue: row.action })}</span>
            {subject !== null && (
              <>
                {' '}
                <span className="text-muted">·</span>{' '}
                <Bidi className="font-medium">{subject}</Bidi>
              </>
            )}
          </p>

          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
            {row.actor === null ? (
              // Not "system", and not blank. Nobody was authenticated, and that
              // is a fact about the event rather than a gap in the record.
              <span className="italic">{t('changelog.noActor')}</span>
            ) : (
              <span className="flex items-center gap-1.5">
                <Avatar user={{ ...row.actor, samAccountName: '' }} size={22} decorative />
                <Bidi>{row.actor.displayName}</Bidi>
              </span>
            )}
            <span aria-hidden="true">·</span>
            <time className={mono} dateTime={row.createdAt} title={formatDateTime(row.createdAt, locale)}>
              {formatRelativeTime(row.createdAt, locale)}
            </time>
            {changes.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span>{t('changelog.fieldsChanged', { count: changes.length })}</span>
              </>
            )}
          </p>
        </div>

        <Button size="sm" variant="ghost" onClick={onToggle} aria-expanded={expanded} aria-controls={detailId}>
          {expanded ? t('changelog.hide') : t('changelog.details')}
        </Button>
      </div>

      {expanded && (
        <div id={detailId} className="mt-3 grid gap-3 border-t border-line pt-3">
          {changes.length > 0 ? (
            <dl className="grid gap-1.5">
              {changes.map((change) => (
                <div key={change.key} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
                  <dt className="label-caps">{change.key}</dt>
                  <dd className="flex flex-wrap items-baseline gap-2">
                    {/*
                      Both sides, always. "The allowance changed in March" is
                      useless six months later without the two numbers, which is
                      exactly why the writers record before AND after.
                    */}
                    <span className={cn('text-muted-2 line-through', mono)}>{change.before}</span>
                    <span aria-hidden="true" className="text-muted-2">
                      →
                    </span>
                    <span className={cn('font-medium text-ink', mono)}>{change.after}</span>
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="text-sm text-muted">{t('changelog.noPayload')}</p>
          )}

          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-2">
            <Pill tone="neutral">{row.entityType}</Pill>
            {row.entityId !== null && <span className={mono}>{row.entityId}</span>}
            {row.ip !== null && (
              <span className={mono} title={t('changelog.ipTitle')}>
                {row.ip}
              </span>
            )}
            {row.userAgent !== null && <span className="truncate">{row.userAgent}</span>}
          </div>
        </div>
      )}
    </li>
  );
}

/** Enough of a uuid to recognise a repeat, short enough not to eat the line. */
const shortId = (id: string): string => id.slice(0, 8);

interface Change {
  key: string;
  before: string;
  after: string;
}

/**
 * A field-level diff of the two recorded payloads.
 *
 * The union of both key sets, so a field that only appears on one side still
 * shows up — the `after`-only case is a value being set for the first time, and
 * the `before`-only case is one being cleared. Both are changes somebody came
 * here to see, and an intersection would hide exactly those two.
 *
 * Unchanged fields are dropped: the writers record whole objects, so a payout
 * approval carries five keys of which one moved.
 */
export function diff(before: unknown, after: unknown): Change[] {
  const a = asRecord(before);
  const b = asRecord(after);
  if (a === null && b === null) return [];

  const keys = [...new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])].sort();
  const out: Change[] = [];
  for (const key of keys) {
    const oldValue = render(a?.[key]);
    const newValue = render(b?.[key]);
    if (oldValue === newValue) continue;
    out.push({ key, before: oldValue, after: newValue });
  }
  return out;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** One line per value. Nested objects are stringified rather than recursed into. */
function render(value: unknown): string {
  if (value === undefined || value === null) return '—';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return JSON.stringify(value);
}
