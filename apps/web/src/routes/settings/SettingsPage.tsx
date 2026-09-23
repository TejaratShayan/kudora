import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { useLocale } from '@/stores/ui';
import { formatDateTime } from '@/lib/format';
import { PageHeader, SectionHeading } from '@/components/primitives/PageHeader';
import { FeedSkeleton } from '@/components/primitives/Skeleton';
import { NavIcon } from '@/components/shell/NavIcon';
import { TagChip } from '@/components/primitives/TagChip';
import { Button } from '@/components/primitives/Button';
import { MoneyFlag, Pill, Toggle } from '@/components/primitives/form';
import { Stepper } from '@/routes/catalogue/CataloguePage';
import { toast } from '@/components/primitives/Toast';
import {
  useAdminSettings,
  useAdminTags,
  useResetRecognitionLimits,
  useRetireAdminTag,
  useUpdateAdminSettings,
} from '@/data/queries';
import type { SettingDto } from '@/data/types';

/**
 * The rules themselves.
 *
 * Every row that changes how coins are created, moved or capped carries an
 * AFFECTS MONEY flag, and the flag sits BEFORE the control rather than after it.
 * That ordering is the point: a warning you read after you have already clicked
 * is a receipt, not a warning.
 *
 * Three of these settings have live dependencies elsewhere in the app and they
 * are real rather than decorative — the largest send filters the amount chips in
 * the give flow, the anti-trading cap rewrites the notice on every profile, and
 * the survey floor moves the threshold bar. Nothing is cached behind a constant.
 */
export default function SettingsPage() {
  const { t } = useTranslation();
  const settings = useAdminSettings();
  const update = useUpdateAdminSettings();

  /**
   * EVERY setting, grouped the way the registry groups them.
   *
   * This used to filter to `kind === 'int'`, which quietly hid half the
   * registry: the two switches that decide whether allowance rolls over and
   * whether the anti-trading cap is enforced at all were unreachable from the
   * product, and both of them change how money behaves.
   */
  const all = settings.data?.settings ?? [];
  const groups = settings.data?.groups ?? [];

  return (
    <div className="page-shell screen-enter max-w-[720px]">
      <PageHeader title={t('settings.title')} subtitle={t('settings.subtitle')} />

      {settings.isPending ? (
        <div className="mt-6">
          <FeedSkeleton count={5} />
        </div>
      ) : (
        groups.map((group) => (
          <section key={group} className="mt-8">
            <SectionHeading rank="label" className="mb-3">
              {t(`settings.group.${group}`, { defaultValue: group })}
            </SectionHeading>
            <div className="flex flex-col gap-2.5">
              {all
                .filter((setting) => setting.group === group)
                .map((setting) => (
                  <SettingRow
                    key={setting.key}
                    setting={setting}
                    busy={update.isPending}
                    onChange={(next) => {
                      update.mutate({ [setting.key]: next });
                      toast(t('settings.saved'), { tone: 'accent' });
                    }}
                  />
                ))}
            </div>
          </section>
        ))
      )}

      <ResetLimitsSection className="mt-11" resetAt={settings.data?.limitsResetAt ?? null} />
      <TagsSection className="mt-11" />
      <AuditSection className="mt-11" rows={settings.data?.settings ?? []} />
    </div>
  );
}

function SettingRow({
  setting,
  busy,
  onChange,
}: {
  setting: SettingDto;
  busy: boolean;
  onChange: (next: unknown) => void;
}) {
  const { t } = useTranslation();
  const locale = useLocale();
  /*
   * A number waits for SAVE. It used to be written on every click of − and +.
   *
   * With a step of 1 that turned one decision into a hundred: taking the pair
   * cap from 150 to 50 in production posted 101 PATCHes two tenths of a second
   * apart, left 101 rows in the change log, and put every value in between live
   * for a moment — 149, 148, … — on a setting marked as affecting money. The
   * buttons and the typed box now edit a local draft, and one save commits it.
   * Toggles still apply at once: a switch is one decision by construction.
   */
  const [pending, setPending] = useState<number | null>(null);

  const label = setting.label[locale] || setting.label.en;
  const help = setting.help[locale] || setting.help.en;

  /**
   * A boolean is a switch, not a stepper, and it gets the WHOLE row rather than
   * a control tucked at the end — "unspent allowance rolls over" is a sentence
   * somebody has to read before they flip it, and a toggle floating beside a
   * truncated label is how that gets flipped by accident.
   */
  if (setting.kind === 'boolean') {
    return (
      <div className="card px-4.5 py-4">
        <Toggle
          checked={setting.value === true}
          onChange={onChange}
          label={label}
          hint={help}
          flag={setting.affectsMoney ? <MoneyFlag /> : undefined}
        />
      </div>
    );
  }

  /**
   * `json` is shown READ-ONLY, deliberately.
   *
   * These are structured policy values — audience filters, notification
   * schedules — and a free-text JSON box in a settings screen is a way to save
   * a malformed policy that fails at the next monthly grant rather than at the
   * moment somebody typed it. It is displayed so an admin can see what is in
   * force, and changing it is a deployment.
   */
  if (setting.kind === 'json') {
    return (
      <div className="card px-4.5 py-4">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-md font-semibold text-ink">{label}</p>
          {setting.affectsMoney && <MoneyFlag />}
          <Pill>{t('settings.readOnly')}</Pill>
        </div>
        <p className="mt-1 max-w-[58ch] text-sm text-muted-2">{help}</p>
        <pre
          dir="ltr"
          className="mt-2.5 overflow-x-auto rounded-card bg-surface-alt px-3 py-2 text-sm text-muted"
        >
          {JSON.stringify(setting.value, null, 2)}
        </pre>
      </div>
    );
  }

  const value = typeof setting.value === 'number' ? setting.value : 0;

  /**
   * The step follows the KIND rather than being a constant: a ratio is stored in
   * basis points, so its buttons move 5% at a time rather than 0.01%. Everything
   * else moves by one.
   *
   * Kudos amounts used to step by 25, on the reasoning that it is the
   * denomination people think in. That was wrong about what these controls are
   * for. They are not a compose box where somebody picks a round number to send
   * — they are the BOUNDS an administrator sets once, and a bound of 30 or 32 is
   * as legitimate as one of 25. With a 25 step those were unreachable: the
   * buttons only ever offer the current value plus a multiple of 25, so a
   * minimum sitting at 5 could go to 30 or 55 and never to 6.
   *
   * The cost is real and is not paid down here: the figure is not typeable, so
   * a large move is now a lot of clicking. Making it an input is the other half
   * and is written up in TODO.md.
   */
  const step = setting.kind === 'ratio' ? 500 : 1;

  return (
    <div className="card flex flex-wrap items-center gap-4 px-4.5 py-4">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-md font-semibold text-ink">{label}</p>
          {setting.affectsMoney && <MoneyFlag />}
        </div>
        <p className="mt-1 max-w-[58ch] text-sm text-muted-2">{help}</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Stepper
          value={pending ?? value}
          step={step}
          min={0}
          busy={busy}
          label={label}
          {...(setting.unit === 'kudos' ? { suffix: 'kudos' as const } : {})}
          // Back to the saved value is no change at all, not a pending one.
          onChange={(next) => setPending(next === value ? null : next)}
        />
        {pending !== null && (
          <>
            <Button
              size="sm"
              variant="primary"
              disabled={busy}
              onClick={() => {
                onChange(pending);
                setPending(null);
              }}
            >
              {t('common.save')}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setPending(null)}>
              {t('common.cancel')}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Clearing the send limits.
 *
 * Sits under the rules rather than beside them because it is not one: the two
 * numbers above are unchanged by it. What it moves is the instant they are
 * counted from, which is the only thing there is to reset — both limits are a
 * count of recognitions since a point in time, and the recognitions themselves
 * are the record of something that happened.
 *
 * Two steps, following the suspension panel. One click clears a rule for the
 * whole company, and a button that does that at rest is a button somebody
 * eventually presses while scrolling.
 */
function ResetLimitsSection({
  resetAt,
  className,
}: {
  resetAt: string | null;
  className?: string;
}) {
  const { t } = useTranslation();
  const locale = useLocale();
  const [armed, setArmed] = useState(false);
  const reset = useResetRecognitionLimits();

  async function confirm(): Promise<void> {
    try {
      await reset.mutateAsync();
      toast(t('settings.resetLimits.done'), { tone: 'accent' });
      setArmed(false);
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), { tone: 'danger' });
    }
  }

  return (
    <section className={className}>
      <SectionHeading rank="label" className="mb-3">
        {t('settings.resetLimits.title')}
      </SectionHeading>

      <div className="card px-5 py-4">
        {armed ? (
          <>
            <p className="text-md font-semibold text-ink">
              {t('settings.resetLimits.confirmTitle')}
            </p>
            <p className="mt-1 max-w-[62ch] text-sm text-muted-2">
              {t('settings.resetLimits.confirmBody')}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="danger" size="sm" busy={reset.isPending} onClick={() => void confirm()}>
                {t('settings.resetLimits.confirm')}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setArmed(false)}>
                {t('settings.resetLimits.cancel')}
              </Button>
            </div>
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-4">
            <div className="min-w-0 flex-1">
              <p className="max-w-[62ch] text-sm text-muted-2">{t('settings.resetLimits.body')}</p>
              <p className="mt-1 text-xs text-muted-3">
                {resetAt === null
                  ? t('settings.resetLimits.never')
                  : t('settings.resetLimits.lastReset', {
                      when: formatDateTime(resetAt, locale),
                    })}
              </p>
            </div>
            <Button variant="secondary" size="sm" onClick={() => setArmed(true)}>
              {t('settings.resetLimits.action')}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}

/**
 * Tags, and retiring one.
 *
 * Retiring removes it from the give flow immediately and leaves every
 * recognition that already carries it untouched. There is no delete, and there
 * should not be: a tag is part of the sentence somebody wrote about a colleague
 * two years ago.
 */
function TagsSection({ className }: { className?: string }) {
  const { t } = useTranslation();
  const tags = useAdminTags();
  const retire = useRetireAdminTag();

  return (
    <section className={className}>
      <SectionHeading rank="label" className="mb-3">{t('settings.tags')}</SectionHeading>
      <div className="card flex flex-wrap gap-2 px-5 py-4">
        {(tags.data ?? [])
          .filter((tag) => tag.isActive)
          .map((tag) => (
            <span key={tag.id} className="inline-flex items-center gap-1">
              <TagChip tag={tag} showMultiplier />
              <button
                type="button"
                aria-label={t('settings.retireTag', { name: tag.slug })}
                disabled={retire.isPending}
                onClick={() => {
                  retire.mutate(tag.id);
                  toast(t('settings.tagRetired'), { tone: 'neutral' });
                }}
                className="pressable grid size-6 place-items-center rounded-full text-muted-3 hover:bg-surface-alt hover:text-danger"
              >
                <NavIcon name="close" size={14} />
              </button>
            </span>
          ))}
      </div>
    </section>
  );
}

/**
 * Recent changes.
 *
 * Built from the settings themselves — each carries who last changed it and
 * when — rather than from a separate audit feed. The API has a real audit log
 * and this screen should read it once it is exposed to the web client; until
 * then this shows the same facts for the rows on this page rather than showing
 * nothing, and it never invents an entry for a setting nobody has touched.
 */
function AuditSection({ rows, className }: { rows: SettingDto[]; className?: string }) {
  const { t } = useTranslation();
  const locale = useLocale();

  const changed = rows
    .filter((setting) => setting.updatedAt !== null)
    .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));

  return (
    <section className={className}>
      <SectionHeading rank="label" className="mb-3">{t('settings.recentChanges')}</SectionHeading>
      {changed.length === 0 ? (
        <p className="card px-5 py-6 text-center text-base text-muted-3">
          {t('settings.noChanges')}
        </p>
      ) : (
        <ul className="card divide-y divide-line-soft">
          {changed.map((setting) => (
            <li key={setting.key} className="flex gap-4 px-5 py-2.5">
              <time
                dateTime={setting.updatedAt ?? undefined}
                className={cn('w-28 shrink-0 text-xs text-muted-3', 'tabular')}
              >
                {setting.updatedAt ? formatDateTime(setting.updatedAt, locale) : ''}
              </time>
              <span className="min-w-0 flex-1 text-base text-ink">
                {setting.label[locale] || setting.label.en}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
