import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { Bidi } from '@/components/primitives/Bidi';
import { SuspensionPanel } from './SuspensionPanel';
import { cn } from '@/lib/cn';
import { useLocale } from '@/stores/ui';
import { formatNumber, numericFontClass } from '@/lib/format';
import { Button } from '@/components/primitives/Button';
import { NavIcon } from '@/components/shell/NavIcon';
import { PageHeader, SectionHeading } from '@/components/primitives/PageHeader';
import { FeedSkeleton } from '@/components/primitives/Skeleton';
import { toast } from '@/components/primitives/Toast';
import {
  ConfigRow,
  EditorSheet,
  Field,
  Pill,
  Select,
  TextArea,
  TextInput,
} from '@/components/primitives/form';
import { api } from '@/data/client';
import {
  qk,
  useRoleMappings,
  useRoleOverrides,
  useUnmappedDepartments,
  useUserSearch,
} from '@/data/queries';
import type { Role } from '@/data/types';

const ROLES: Role[] = ['EMPLOYEE', 'TEAM_LEAD', 'CAFE_OPERATOR', 'HR_ADMIN', 'SUPER_ADMIN'];

/**
 * Who gets which role, and how the directory becomes this app's roster.
 *
 * This is the most consequential screen in the admin panel: role assignment is
 * how every other permission is granted, which is why the API restricts the
 * writes here to SUPER_ADMIN alone. The screen exists because the endpoints
 * have existed for months with no way in — the first directory sync, the
 * unmapped-department review queue and role overrides were all curl-only.
 */
export default function AccessPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();

  const mappings = useRoleMappings();
  const overrides = useRoleOverrides();
  const unmapped = useUnmappedDepartments();

  const [syncing, setSyncing] = useState(false);
  const [mappingDraft, setMappingDraft] = useState<{ groupDn: string; role: Role } | null>(null);
  const [overrideDraft, setOverrideDraft] = useState<{
    query: string;
    userId: string | null;
    role: Role;
    reason: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const people = useUserSearch(
    overrideDraft?.query ?? '',
    (overrideDraft?.query ?? '').trim().length >= 2,
  );

  async function runSync(): Promise<void> {
    setSyncing(true);
    try {
      await api.triggerDirectorySync();
      toast(t('access.syncQueued'), { tone: 'accent' });
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : t('errors.loadFailed'), { tone: 'danger' });
    } finally {
      setSyncing(false);
    }
  }

  async function saveMapping(): Promise<void> {
    if (!mappingDraft) return;
    setError(null);
    try {
      await api.createRoleMapping(mappingDraft);
      await qc.invalidateQueries({ queryKey: qk.roleMappings });
      toast(t('access.mappingSaved'), { tone: 'accent' });
      setMappingDraft(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('errors.loadFailed'));
    }
  }

  async function saveOverride(): Promise<void> {
    if (!overrideDraft?.userId) return;
    setError(null);
    try {
      await api.grantRoleOverride({
        userId: overrideDraft.userId,
        role: overrideDraft.role,
        reason: overrideDraft.reason.trim(),
      });
      await qc.invalidateQueries({ queryKey: qk.roleOverrides });
      toast(t('access.overrideSaved'), { tone: 'accent' });
      setOverrideDraft(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('errors.loadFailed'));
    }
  }

  if (mappings.isPending || overrides.isPending) {
    return (
      <div className="page-shell max-w-[820px]">
        <FeedSkeleton count={3} />
      </div>
    );
  }

  return (
    <div className="page-shell screen-enter max-w-[820px]">
      <PageHeader
        title={t('access.title')}
        subtitle={t('access.subtitle')}
        action={
          <Button variant="primary" iconStart={<NavIcon name="refresh" size={16} />} busy={syncing} onClick={() => void runSync()}>
            {t('access.sync')}
          </Button>
        }
      />

      {/* ── The review queue ───────────────────────────────────────────── */}
      {(unmapped.data ?? []).length > 0 && (
        <section className="mt-6">
          <div className="rounded-card border border-warn-line bg-warn-soft px-4.5 py-4">
            <p className="text-md font-semibold text-warn">{t('access.unmappedTitle')}</p>
            <p className="mt-1 max-w-[58ch] text-sm text-warn">{t('access.unmappedHint')}</p>
            <ul className="mt-3 flex flex-col gap-1.5">
              {(unmapped.data ?? []).map((row) => (
                <li key={row.departmentRaw} className="flex items-center justify-between gap-3">
                  <code dir="ltr" className="text-base text-ink">
                    {row.departmentRaw}
                  </code>
                  <UnmappedCount count={row.userCount} />
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {/* ── Group → role mappings ──────────────────────────────────────── */}
      <section className="mt-8">
        <SectionHeading
          rank="label"
          className="mb-3"
          action={
            <Button
              size="sm"
              onClick={() => {
                setMappingDraft({ groupDn: '', role: 'HR_ADMIN' });
                setError(null);
              }}
            >
              {t('access.addMapping')}
            </Button>
          }
        >
          {t('access.mappings')}
        </SectionHeading>
        <p className="mb-3 max-w-[58ch] text-sm text-muted-2">{t('access.mappingsHint')}</p>

        <ul className="flex flex-col gap-2.5">
          {(mappings.data ?? []).map((mapping) => (
            <ConfigRow
              key={mapping.id}
              dimmed={!mapping.isActive}
              title={
                <code dir="ltr" className="text-base">
                  {mapping.groupDn}
                </code>
              }
              badges={
                <>
                  <Pill tone="accent">{t(`allowances.role.${mapping.role}`)}</Pill>
                  {!mapping.isActive && <Pill>{t('access.inactive')}</Pill>}
                </>
              }
              actions={
                <Button
                  size="sm"
                  variant={mapping.isActive ? 'danger' : 'secondary'}
                  onClick={() => {
                    void api
                      .updateRoleMapping(mapping.id, { isActive: !mapping.isActive })
                      .then(() => qc.invalidateQueries({ queryKey: qk.roleMappings }));
                  }}
                >
                  {mapping.isActive ? t('access.deactivate') : t('access.activate')}
                </Button>
              }
            />
          ))}
        </ul>
      </section>

      {/* ── Per-person role overrides ──────────────────────────────────── */}
      <section className="mt-8">
        <SectionHeading
          rank="label"
          className="mb-3"
          action={
            <Button
              size="sm"
              onClick={() => {
                setOverrideDraft({ query: '', userId: null, role: 'CAFE_OPERATOR', reason: '' });
                setError(null);
              }}
            >
              {t('access.addOverride')}
            </Button>
          }
        >
          {t('access.overrides')}
        </SectionHeading>
        <p className="mb-3 max-w-[58ch] text-sm text-muted-2">{t('access.overridesHint')}</p>

        {(overrides.data ?? []).length === 0 ? (
          <p className="card px-5 py-6 text-center text-base text-muted-3">
            {t('access.noOverrides')}
          </p>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {(overrides.data ?? []).map((override) => (
              <ConfigRow
                key={override.id}
                title={override.user.displayName}
                badges={<Pill tone="accent">{t(`allowances.role.${override.role}`)}</Pill>}
                meta={override.reason}
                actions={
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => {
                      void api
                        .revokeRoleOverride(override.userId, override.role)
                        .then(() => qc.invalidateQueries({ queryKey: qk.roleOverrides }));
                      toast(t('access.overrideRevoked'), { tone: 'neutral' });
                    }}
                  >
                    {t('allowances.remove')}
                  </Button>
                }
              />
            ))}
          </ul>
        )}
      </section>

      {/* ── Editors ────────────────────────────────────────────────────── */}
      <EditorSheet
        open={mappingDraft !== null}
        title={t('access.newMapping')}
        subtitle={t('access.newMappingSubtitle')}
        onClose={() => setMappingDraft(null)}
        onSave={() => void saveMapping()}
        error={error}
      >
        {mappingDraft && (
          <>
            <Field label={t('access.field.groupDn')} hint={t('access.groupDnHint')}>
              <TextInput
                value={mappingDraft.groupDn}
                mono
                dir="ltr"
                placeholder="CN=Kudora-HR,OU=Groups,DC=corp,DC=example"
                onChange={(groupDn) => setMappingDraft({ ...mappingDraft, groupDn })}
              />
            </Field>
            <Field label={t('allowances.field.role')}>
              <Select
                value={mappingDraft.role}
                onChange={(role) => setMappingDraft({ ...mappingDraft, role })}
                options={ROLES.map((value) => ({
                  value,
                  label: t(`allowances.role.${value}`),
                }))}
              />
            </Field>
          </>
        )}
      </EditorSheet>

      <EditorSheet
        open={overrideDraft !== null}
        title={t('access.newOverride')}
        subtitle={t('access.newOverrideSubtitle')}
        onClose={() => setOverrideDraft(null)}
        onSave={() => void saveOverride()}
        error={error}
      >
        {overrideDraft && (
          <>
            <Field label={t('allowances.field.person')} hint={t('allowances.personHint')}>
              <input
                value={overrideDraft.query}
                onChange={(e) =>
                  setOverrideDraft({ ...overrideDraft, query: e.target.value, userId: null })
                }
                placeholder={t('give.searchPlaceholder')}
                className="field px-3.5 py-2.5 text-lg"
              />
            </Field>

            {(people.data ?? []).length > 0 && (
              <div className="flex flex-wrap gap-2">
                {(people.data ?? []).map((person) => (
                  <button
                    key={person.id}
                    type="button"
                    aria-pressed={overrideDraft.userId === person.id}
                    onClick={() => setOverrideDraft({ ...overrideDraft, userId: person.id })}
                    className={cn(
                      'pressable rounded-pill border px-3 py-1.5 text-base',
                      overrideDraft.userId === person.id
                        ? 'border-accent-line bg-accent-soft text-accent-strong'
                        : 'border-line-input bg-surface text-ink hover:border-accent',
                    )}
                  >
                    <Bidi>{person.displayName}</Bidi>
                  </button>
                ))}
              </div>
            )}

            <Field label={t('allowances.field.role')} hint={t('access.overrideRoleHint')}>
              <Select
                value={overrideDraft.role}
                onChange={(role) => setOverrideDraft({ ...overrideDraft, role })}
                options={ROLES.map((value) => ({
                  value,
                  label: t(`allowances.role.${value}`),
                }))}
              />
            </Field>

            <Field label={t('allowances.field.reason')} hint={t('allowances.reasonHint')}>
              <TextArea
                value={overrideDraft.reason}
                rows={3}
                onChange={(reason) => setOverrideDraft({ ...overrideDraft, reason })}
              />
            </Field>

            {(overrideDraft.userId === null || overrideDraft.reason.trim().length < 10) && (
              <p className="text-sm text-muted-2">{t('allowances.overrideIncomplete')}</p>
            )}
          </>
        )}
      </EditorSheet>

      <SuspensionPanel />

    </div>
  );
}

function UnmappedCount({ count }: { count: number }) {
  const { t } = useTranslation();
  const locale = useLocale();
  return (
    <span className={cn('shrink-0 text-sm text-warn', numericFontClass(locale))}>
      {t('access.people', { count: formatNumber(count, locale) })}
    </span>
  );
}
