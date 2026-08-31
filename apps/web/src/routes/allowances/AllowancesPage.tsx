import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Bidi } from '@/components/primitives/Bidi';
import { cn } from '@/lib/cn';
import { useLocale } from '@/stores/ui';
import { formatKudos, numericFontClass } from '@/lib/format';
import { Button } from '@/components/primitives/Button';
import { PageHeader, SectionHeading } from '@/components/primitives/PageHeader';
import { FeedSkeleton } from '@/components/primitives/Skeleton';
import { toast } from '@/components/primitives/Toast';
import {
  ConfigRow,
  EditorSheet,
  Field,
  MoneyFlag,
  NumberInput,
  Pill,
  Select,
  TextArea,
} from '@/components/primitives/form';
import { Stepper } from '@/routes/catalogue/CataloguePage';
import {
  useAdminAllowance,
  useAdminSettings,
  useClearAllowanceOverride,
  useCreateAllowanceRule,
  useDeleteAllowanceRule,
  useDepartments,
  useSetAllowanceOverride,
  useUpdateAdminSettings,
  useUpdateAllowanceRule,
  useMe,
  useUserSearch,
} from '@/data/queries';
import { useQueryClient } from '@tanstack/react-query';
import { JALALI_MONTHS } from '@kudora/shared';
import { api } from '@/data/client';
import { qk } from '@/data/queries';
import type { Role } from '@/data/types';

const ROLES: Role[] = ['EMPLOYEE', 'TEAM_LEAD', 'CAFE_OPERATOR', 'HR_ADMIN', 'SUPER_ADMIN'];

/**
 * Who gets how much to give away each month.
 *
 * Three tiers, and the order they resolve in is the whole feature: a per-person
 * override beats a rule, a rule that names both a department and a role beats
 * one that names either, and the company default is what applies when nothing
 * else matched. The screen is laid out in that order top to bottom so the
 * precedence is readable rather than something to remember.
 *
 * EVERY control here moves money. There is no unflagged field on this page.
 */
export default function AllowancesPage() {
  const { t } = useTranslation();
  const locale = useLocale();
  const mono = numericFontClass(locale);

  const allowance = useAdminAllowance();
  const departments = useDepartments();
  const settings = useAdminSettings();
  const updateSettings = useUpdateAdminSettings();

  const createRule = useCreateAllowanceRule();
  const updateRule = useUpdateAllowanceRule();
  const deleteRule = useDeleteAllowanceRule();

  const setOverride = useSetAllowanceOverride();
  const clearOverride = useClearAllowanceOverride();

  const [ruleDraft, setRuleDraft] = useState<{
    departmentId: string;
    role: Role | '';
    amount: number;
  } | null>(null);
  const [overrideDraft, setOverrideDraft] = useState<{
    query: string;
    userId: string | null;
    displayName: string;
    amount: number;
    reason: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const people = useUserSearch(
    overrideDraft?.query ?? '',
    (overrideDraft?.query ?? '').trim().length >= 2,
  );

  const companyDefault =
    (settings.data?.settings.find((s) => s.key === 'allowance.monthlyAmount')?.value as
      | number
      | undefined) ?? allowance.data?.companyDefault ?? 0;

  async function saveRule(): Promise<void> {
    if (!ruleDraft) return;
    setError(null);
    try {
      await createRule.mutateAsync({
        departmentId: ruleDraft.departmentId === '' ? null : ruleDraft.departmentId,
        role: ruleDraft.role === '' ? null : ruleDraft.role,
        amount: ruleDraft.amount,
      });
      toast(t('allowances.ruleSaved'), { tone: 'accent' });
      setRuleDraft(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('errors.loadFailed'));
    }
  }

  async function saveOverride(): Promise<void> {
    if (!overrideDraft?.userId) return;
    setError(null);
    try {
      await setOverride.mutateAsync({
        userId: overrideDraft.userId,
        amount: overrideDraft.amount,
        reason: overrideDraft.reason.trim(),
      });
      toast(t('allowances.overrideSaved'), { tone: 'accent' });
      setOverrideDraft(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('errors.loadFailed'));
    }
  }

  if (allowance.isPending || settings.isPending) {
    return (
      <div className="page-shell max-w-[820px]">
        <FeedSkeleton count={3} />
      </div>
    );
  }

  const rules = allowance.data?.rules ?? [];
  const overrides = allowance.data?.overrides ?? [];

  return (
    <div className="page-shell screen-enter max-w-[820px]">
      <PageHeader title={t('allowances.title')} subtitle={t('allowances.subtitle')} />

      <PeriodCard />

      {/* ── 3. The company default ─────────────────────────────────────── */}
      <section className="mt-6">
        <SectionHeading rank="label" className="mb-3">
          {t('allowances.companyDefault')}
        </SectionHeading>
        <div className="card flex flex-wrap items-center gap-4 px-4.5 py-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-md font-semibold text-ink">{t('allowances.everyone')}</p>
              <MoneyFlag />
            </div>
            <p className="mt-1 max-w-[58ch] text-sm text-muted-2">
              {t('allowances.companyDefaultHint')}
            </p>
          </div>
          <Stepper
            value={companyDefault}
            step={50}
            min={0}
            busy={updateSettings.isPending}
            suffix="kudos"
            label={t('allowances.companyDefault')}
            onChange={(next) => {
              updateSettings.mutate({ 'allowance.monthlyAmount': next });
              toast(t('settings.saved'), { tone: 'accent' });
            }}
          />
        </div>
      </section>

      {/* ── 2. Department and role rules ───────────────────────────────── */}
      <section className="mt-8">
        <SectionHeading
          rank="label"
          className="mb-3"
          action={
            <Button
              size="sm"
              onClick={() => {
                setRuleDraft({ departmentId: '', role: '', amount: companyDefault });
                setError(null);
              }}
            >
              {t('allowances.addRule')}
            </Button>
          }
        >
          {t('allowances.rules')}
        </SectionHeading>
        <p className="mb-3 max-w-[58ch] text-sm text-muted-2">{t('allowances.rulesHint')}</p>

        {rules.length === 0 ? (
          <p className="card px-5 py-6 text-center text-base text-muted-3">
            {t('allowances.noRules')}
          </p>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {rules.map((rule) => (
              <ConfigRow
                key={rule.id}
                dimmed={!rule.isActive}
                title={
                  <>
                    {rule.department
                      ? rule.department.name[locale] || rule.department.name.en
                      : t('allowances.anyDepartment')}
                    {rule.role && (
                      <>
                        <span aria-hidden="true"> · </span>
                        {t(`allowances.role.${rule.role}`)}
                      </>
                    )}
                  </>
                }
                badges={!rule.isActive ? <Pill>{t('allowances.paused')}</Pill> : null}
                meta={
                  <span className={mono}>
                    <bdi>{formatKudos(rule.amount, locale)}</bdi>{' '}
                    {t('allowances.perMonth')}
                  </span>
                }
                actions={
                  <>
                    <Stepper
                      value={rule.amount}
                      step={50}
                      min={0}
                      busy={updateRule.isPending}
                      suffix="kudos"
                      label={t('allowances.rules')}
                      onChange={(amount) => updateRule.mutate({ id: rule.id, input: { amount } })}
                    />
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={deleteRule.isPending}
                      onClick={() => {
                        deleteRule.mutate(rule.id);
                        toast(t('allowances.ruleRemoved'), { tone: 'neutral' });
                      }}
                    >
                      {t('allowances.remove')}
                    </Button>
                  </>
                }
              />
            ))}
          </ul>
        )}
      </section>

      {/* ── 1. Per-person overrides ────────────────────────────────────── */}
      <section className="mt-8">
        <SectionHeading
          rank="label"
          className="mb-3"
          action={
            <Button
              size="sm"
              onClick={() => {
                setOverrideDraft({
                  query: '',
                  userId: null,
                  displayName: '',
                  amount: companyDefault,
                  reason: '',
                });
                setError(null);
              }}
            >
              {t('allowances.addOverride')}
            </Button>
          }
        >
          {t('allowances.overrides')}
        </SectionHeading>
        <p className="mb-3 max-w-[58ch] text-sm text-muted-2">{t('allowances.overridesHint')}</p>

        {overrides.length === 0 ? (
          <p className="card px-5 py-6 text-center text-base text-muted-3">
            {t('allowances.noOverrides')}
          </p>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {overrides.map((override) => (
              <ConfigRow
                key={override.id}
                title={override.user.displayName}
                meta={
                  <>
                    <span className={mono}>
                      <bdi>{formatKudos(override.amount, locale)}</bdi>{' '}
                      {t('allowances.perMonth')}
                    </span>
                    <span aria-hidden="true"> · </span>
                    {/* The reason is mandatory server-side and shown here, because
                        an unexplained exception to a money rule is the thing an
                        audit asks about first. */}
                    {override.reason}
                  </>
                }
                actions={
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={clearOverride.isPending}
                    onClick={() => {
                      clearOverride.mutate(override.userId);
                      toast(t('allowances.overrideRemoved'), { tone: 'neutral' });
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
        open={ruleDraft !== null}
        title={t('allowances.newRule')}
        subtitle={t('allowances.newRuleSubtitle')}
        onClose={() => setRuleDraft(null)}
        onSave={() => void saveRule()}
        saving={createRule.isPending}
        error={error}
      >
        {ruleDraft && (
          <>
            <Field label={t('allowances.field.department')}>
              <Select
                value={ruleDraft.departmentId}
                onChange={(departmentId) => setRuleDraft({ ...ruleDraft, departmentId })}
                options={[
                  { value: '', label: t('allowances.anyDepartment') },
                  ...(departments.data ?? []).map((d) => ({
                    value: d.id,
                    label: d.name[locale] || d.name.en,
                  })),
                ]}
              />
            </Field>

            <Field label={t('allowances.field.role')}>
              <Select
                value={ruleDraft.role}
                onChange={(role) => setRuleDraft({ ...ruleDraft, role })}
                options={[
                  { value: '' as const, label: t('allowances.anyRole') },
                  ...ROLES.map((value) => ({ value, label: t(`allowances.role.${value}`) })),
                ]}
              />
            </Field>

            <Field label={t('allowances.field.amount')} flag={<MoneyFlag />}>
              <NumberInput
                value={ruleDraft.amount}
                min={0}
                step={50}
                onChange={(amount) => setRuleDraft({ ...ruleDraft, amount: amount ?? 0 })}
                suffix="ᵏ"
              />
            </Field>

            {ruleDraft.departmentId === '' && ruleDraft.role === '' && (
              <p role="alert" className="text-sm text-danger">
                {t('allowances.ruleNeedsTarget')}
              </p>
            )}
          </>
        )}
      </EditorSheet>

      <EditorSheet
        open={overrideDraft !== null}
        title={t('allowances.newOverride')}
        subtitle={t('allowances.newOverrideSubtitle')}
        onClose={() => setOverrideDraft(null)}
        onSave={() => void saveOverride()}
        saving={setOverride.isPending}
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
                    onClick={() =>
                      setOverrideDraft({
                        ...overrideDraft,
                        userId: person.id,
                        displayName: person.displayName,
                      })
                    }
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

            <Field label={t('allowances.field.amount')} flag={<MoneyFlag />}>
              <NumberInput
                value={overrideDraft.amount}
                min={0}
                step={50}
                onChange={(amount) =>
                  setOverrideDraft({ ...overrideDraft, amount: amount ?? 0 })
                }
                suffix="ᵏ"
              />
            </Field>

            {/*
              Mandatory, and at least ten characters server-side. An override
              without a stated reason is not audited, it is merely logged — and
              the person who has to explain it in six months is rarely the person
              who set it.
            */}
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
    </div>
  );
}

/**
 * The allowance period, and the button that opens one.
 *
 * ── Why this is the loudest thing on the screen when it is empty ─────────────
 *
 * Nothing else in the product works until a period is open: no wallet exists,
 * so `GET /me` returns `wallet: null`, the balances card shows dashes, and every
 * send is refused for want of a balance. That state is also the DEFAULT on a new
 * deployment — the monthly rollover runs on the first of the month, so a company
 * that installs Kudora on the 15th has a fortnight of a product that appears
 * broken and says nothing about why.
 *
 * So the empty state explains rather than just offering a button, and the button
 * says what it will do rather than "run".
 */
function PeriodCard() {
  const { t } = useTranslation();
  const me = useMe();
  const qc = useQueryClient();
  const [running, setRunning] = useState(false);

  const period = me.data?.period ?? null;

  async function rollover(): Promise<void> {
    setRunning(true);
    try {
      await api.triggerPeriodRollover();
      toast(t('allowances.rolloverQueued'), { tone: 'accent' });
      // The grant happens in the worker, so there is nothing to refetch yet —
      // but the period appears as soon as it does, and /me is what carries it.
      await qc.invalidateQueries({ queryKey: qk.me });
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : t('errors.loadFailed'), { tone: 'danger' });
    } finally {
      setRunning(false);
    }
  }

  return (
    <section className="mt-6">
      <SectionHeading rank="label" className="mb-3">
        {t('allowances.period')}
      </SectionHeading>

      <div className="card flex flex-wrap items-center gap-4 px-4.5 py-4">
        <div className="min-w-0 flex-1">
          {period === null ? (
            <>
              <p className="text-md font-semibold text-warn">{t('allowances.noPeriod')}</p>
              <p className="mt-1 max-w-[58ch] text-sm text-muted-2">
                {t('allowances.noPeriodHint')}
              </p>
            </>
          ) : (
            <>
              <p className="text-md font-semibold text-ink">
                {t('allowances.periodOpen', {
                  month: `${JALALI_MONTHS[period.month - 1] ?? period.month} ${period.year}`,
                })}
              </p>
              <p className="mt-1 max-w-[58ch] text-sm text-muted-2">
                {t('allowances.periodHint')}
              </p>
            </>
          )}
        </div>

        <Button
          variant={period === null ? 'primary' : 'ghost'}
          disabled={running}
          onClick={() => void rollover()}
        >
          {period === null ? t('allowances.openPeriod') : t('allowances.regrant')}
        </Button>
      </div>
    </section>
  );
}
