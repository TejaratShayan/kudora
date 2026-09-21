import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Avatar } from '@/components/Avatar';
import { Bidi } from '@/components/primitives/Bidi';
import { Button } from '@/components/primitives/Button';
import { cn } from '@/lib/cn';
import { autoDir, formatDateTime } from '@/lib/format';
import { toast } from '@/components/primitives/Toast';
import {
  useRestoreUser,
  useSuspendUser,
  useSuspendedUsers,
  useUserSearch,
} from '@/data/queries';
import { useLocale } from '@/stores/ui';

/**
 * Suspending an account, and lifting it.
 *
 * ── What suspension is, and what it is not ───────────────────────────────────
 *
 * It blocks sign-in, ends any session already open, removes the person from
 * search, the directory and the leaderboard, and refuses Kudos addressed to
 * them. It does NOT delete anything: their history stays, the Kudos they sent
 * stay on other people's walls, and their balance is untouched. That is the
 * difference between suspending somebody and pretending they were never here,
 * and only the first is reversible.
 *
 * It is also separate from the directory's own view. A person can be perfectly
 * active in Active Directory and suspended here — the nightly sync will not
 * lift it, which is the entire reason the two are different columns.
 *
 * The reason field is required, and the copy says who reads it: an administrator
 * three weeks from now deciding whether to restore. "Disabled by an admin" with
 * no cause is a question nobody can answer.
 */
export function SuspensionPanel() {
  const { t } = useTranslation();
  const locale = useLocale();

  const suspended = useSuspendedUsers();
  const suspend = useSuspendUser();
  const restore = useRestoreUser();

  const [query, setQuery] = useState('');
  const [target, setTarget] = useState<{ id: string; displayName: string } | null>(null);
  const [reason, setReason] = useState('');
  const results = useUserSearch(query, query.trim().length >= 2);

  async function confirm(): Promise<void> {
    if (target === null) return;
    try {
      await suspend.mutateAsync({ userId: target.id, reason: reason.trim() });
      toast(t('suspension.done', { name: target.displayName }), { tone: 'warn' });
      setTarget(null);
      setReason('');
      setQuery('');
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), { tone: 'danger' });
    }
  }

  const rows = suspended.data ?? [];

  return (
    <section className="mt-8">
      <h2 className="text-lg font-bold text-ink">{t('suspension.title')}</h2>
      <p className="mt-1 max-w-[64ch] text-md text-muted">{t('suspension.body')}</p>

      {/* ── Suspend somebody ──────────────────────────────────────────────── */}
      <div className="mt-4 rounded-sheet border border-line bg-surface p-4 shadow-card">
        {target === null ? (
          <>
            <label className="block text-sm font-semibold text-ink" htmlFor="suspend-search">
              {t('suspension.find')}
            </label>
            <input
              id="suspend-search"
              className="field mt-1.5"
              value={query}
              dir={autoDir(query)}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('people.searchPlaceholder')}
              type="search"
            />
            {(results.data ?? []).length > 0 && (
              <ul className="mt-2 grid gap-1.5">
                {(results.data ?? []).slice(0, 6).map((person) => (
                  <li
                    key={person.id}
                    className="flex items-center justify-between gap-3 rounded-panel border border-line px-3 py-2"
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Avatar user={person} size={28} />
                      <span className="truncate text-md text-ink">
                        <Bidi>{person.displayName}</Bidi>
                      </span>
                    </span>
                    <Button size="sm" variant="danger" onClick={() => setTarget(person)}>
                      {t('suspension.suspend')}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <>
            <p className="text-md font-semibold text-ink">
              {t('suspension.confirmTitle')} <Bidi>{target.displayName}</Bidi>
            </p>
            <p className="mt-1 text-sm text-muted">{t('suspension.confirmBody')}</p>

            <label className="mt-3 block text-sm font-semibold text-ink" htmlFor="suspend-reason">
              {t('suspension.reasonLabel')}
            </label>
            <input
              id="suspend-reason"
              className="field mt-1.5"
              value={reason}
              dir={autoDir(reason)}
              onChange={(event) => setReason(event.target.value)}
              placeholder={t('suspension.reasonPlaceholder')}
            />
            <p className="mt-1 text-sm text-muted-2">{t('suspension.reasonHint')}</p>

            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                variant="danger"
                size="sm"
                disabled={reason.trim().length < 3 || suspend.isPending}
                onClick={() => void confirm()}
              >
                {t('suspension.confirm')}
              </Button>
              <Button size="sm" onClick={() => setTarget(null)}>
                {t('common.cancel')}
              </Button>
            </div>
          </>
        )}
      </div>

      {/* ── Who is currently suspended ────────────────────────────────────── */}
      <h3 className="mt-6 text-md font-bold text-ink">{t('suspension.currentTitle')}</h3>
      {rows.length === 0 ? (
        <p className="mt-1.5 text-md text-muted">{t('suspension.none')}</p>
      ) : (
        <ul className="mt-3 grid gap-2">
          {rows.map((row) => (
            <li
              key={row.id}
              className={cn(
                'flex flex-wrap items-center justify-between gap-3',
                'rounded-panel border border-warn-line bg-warn-soft px-4 py-3',
              )}
            >
              <div className="min-w-0">
                <p className="truncate text-md font-semibold text-ink">
                  <Bidi>{row.displayName}</Bidi>
                </p>
                <p className="text-sm text-muted">
                  <Bidi>{row.suspendedReason ?? ''}</Bidi>
                  {row.suspendedAt !== null && (
                    <>
                      <span aria-hidden="true"> · </span>
                      {formatDateTime(row.suspendedAt, locale)}
                    </>
                  )}
                </p>
                {row.suspendedBy !== null && (
                  <p className="text-sm text-muted-2">
                    {t('suspension.by', { name: row.suspendedBy.displayName })}
                  </p>
                )}
              </div>
              <Button
                size="sm"
                disabled={restore.isPending}
                onClick={() => {
                  restore.mutate(row.id);
                }}
              >
                {t('suspension.restore')}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
