import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { useLocale } from '@/stores/ui';
import { formatKudos, formatNumber, numericFontClass, toLatinDigits } from '@/lib/format';
import { Button } from '@/components/primitives/Button';
import { NavIcon } from '@/components/shell/NavIcon';
import { PageHeader } from '@/components/primitives/PageHeader';
import { FeedSkeleton } from '@/components/primitives/Skeleton';
import { toast } from '@/components/primitives/Toast';
import {
  ConfigRow,
  EditorSheet,
  Field,
  I18nInput,
  MoneyFlag,
  NumberInput,
  Pill,
  Select,
  TextInput,
  Toggle,
} from '@/components/primitives/form';
import {
  useAdminRewards,
  useAdminVendors,
  useCreateAdminReward,
  useRetireAdminReward,
  useUpdateAdminReward,
} from '@/data/queries';
import type { AdminRewardDto, FulfillmentType, RewardCategory } from '@/data/types';

/** The unions come from the schema; listing them here keeps the order stable. */
const CATEGORIES: RewardCategory[] = [
  'PHYSICAL',
  'EXPERIENCE',
  'MONETARY',
  'CHARITY',
  'CAFE',
  'CUSTOM',
];

const FULFILMENTS: FulfillmentType[] = [
  'MANUAL',
  'DIGITAL_CODE',
  'EXTERNAL',
  'PAYROLL',
  'INSTANT_VOUCHER',
];

interface Draft {
  slug: string;
  title: { en: string; fa: string };
  description: { en: string; fa: string };
  cost: number;
  category: RewardCategory;
  fulfillmentType: FulfillmentType;
  requiresApproval: boolean;
  stock: number | null;
  dailyLimitPerUser: number | null;
  voucherTtlMinutes: number | null;
  etaDays: number | null;
  vendorId: string | null;
  isActive: boolean;
}

const BLANK: Draft = {
  slug: '',
  title: { en: '', fa: '' },
  description: { en: '', fa: '' },
  cost: 100,
  category: 'PHYSICAL',
  fulfillmentType: 'MANUAL',
  requiresApproval: true,
  stock: null,
  dailyLimitPerUser: null,
  voucherTtlMinutes: null,
  etaDays: null,
  vendorId: null,
  isActive: true,
};

/**
 * The catalogue — what the store sells, what it costs, and how it is handed over.
 *
 * Everything the storefront renders is editable here, and nothing in the app
 * branches on a reward's slug or name: behaviour comes from `category` and
 * `fulfillmentType`. That is what makes "add a second café item" a data change
 * rather than a release, and it is the reason this screen exposes both fields
 * rather than hiding them behind a preset.
 */
export default function CataloguePage() {
  const { t } = useTranslation();
  const locale = useLocale();

  const rewards = useAdminRewards();
  const vendors = useAdminVendors();
  const create = useCreateAdminReward();
  const update = useUpdateAdminReward();
  const retire = useRetireAdminReward();

  const [editing, setEditing] = useState<AdminRewardDto | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);

  const rows = [...(rewards.data ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
  const saving = create.isPending || update.isPending;

  function openEdit(reward: AdminRewardDto): void {
    setEditing(reward);
    setDraft({
      slug: reward.slug,
      title: { en: reward.title.en, fa: reward.title.fa },
      description: { en: reward.description.en, fa: reward.description.fa },
      cost: reward.cost,
      category: reward.category,
      fulfillmentType: reward.fulfillmentType,
      requiresApproval: reward.requiresApproval,
      stock: reward.stock,
      dailyLimitPerUser: reward.dailyLimitPerUser,
      voucherTtlMinutes: reward.voucherTtlMinutes,
      etaDays: reward.etaDays,
      vendorId: reward.vendorId,
      isActive: reward.isActive,
    });
    setError(null);
  }

  /**
   * Creating from a supplier pre-fills its defaults.
   *
   * The café supplier knows its items are instant vouchers that expire in
   * fifteen minutes and need no approval — three fields somebody would
   * otherwise get wrong once and only discover at a counter.
   */
  function openNew(): void {
    setEditing(null);
    setDraft({ ...BLANK });
    setError(null);
  }

  function applyVendorDefaults(vendorId: string | null, current: Draft): Draft {
    const vendor = (vendors.data ?? []).find((v) => v.id === vendorId);
    if (!vendor) return { ...current, vendorId };
    return {
      ...current,
      vendorId,
      fulfillmentType: vendor.defaultFulfillmentType ?? current.fulfillmentType,
      requiresApproval: vendor.defaultRequiresApproval ?? current.requiresApproval,
      voucherTtlMinutes: vendor.defaultVoucherTtlMinutes ?? current.voucherTtlMinutes,
    };
  }

  async function save(): Promise<void> {
    if (!draft) return;
    setError(null);
    try {
      if (editing) {
        await update.mutateAsync({
          id: editing.id,
          input: {
            title: draft.title,
            description: draft.description,
            cost: draft.cost,
            isActive: draft.isActive,
            requiresApproval: draft.requiresApproval,
            dailyLimitPerUser: draft.dailyLimitPerUser,
            voucherTtlMinutes: draft.voucherTtlMinutes,
            etaDays: draft.etaDays,
          },
        });
      } else {
        await create.mutateAsync({
          slug: draft.slug.trim(),
          title: draft.title,
          description: draft.description,
          cost: draft.cost,
          category: draft.category,
          fulfillmentType: draft.fulfillmentType,
          requiresApproval: draft.requiresApproval,
          stock: draft.stock,
          dailyLimitPerUser: draft.dailyLimitPerUser,
          voucherTtlMinutes: draft.voucherTtlMinutes,
          etaDays: draft.etaDays,
          vendorId: draft.vendorId,
          isActive: draft.isActive,
        });
      }
      toast(t('catalogue.saved'), { tone: 'accent' });
      setDraft(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('errors.loadFailed'));
    }
  }

  /**
   * The one coherence rule, checked here so the admin reads a sentence instead
   * of a database constraint: an instant voucher cannot require approval,
   * because the approval would land after the customer walked off with it.
   */
  const incoherent =
    draft !== null && draft.fulfillmentType === 'INSTANT_VOUCHER' && draft.requiresApproval;

  const valid =
    draft !== null &&
    !incoherent &&
    draft.title.en.trim().length > 0 &&
    draft.title.fa.trim().length > 0 &&
    draft.cost > 0 &&
    (editing !== null || /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(draft.slug.trim()));

  return (
    <div className="page-shell screen-enter max-w-[900px]">
      <PageHeader
        title={t('catalogue.title')}
        subtitle={t('catalogue.subtitle')}
        action={
          <Button variant="primary" iconStart={<NavIcon name="plus" size={16} />} onClick={openNew}>
            {t('catalogue.new')}
          </Button>
        }
      />

      <div className="mt-6">
        {rewards.isPending ? (
          <FeedSkeleton count={4} />
        ) : (
          <ul className="flex flex-col gap-2.5">
            {rows.map((reward) => (
              <ConfigRow
                key={reward.id}
                dimmed={!reward.isActive}
                title={reward.title[locale] || reward.title.en}
                badges={
                  <>
                    {!reward.isActive && <Pill>{t('catalogue.retired')}</Pill>}
                    {reward.fulfillmentType === 'INSTANT_VOUCHER' && (
                      <Pill tone="accent">{t('catalogue.instant')}</Pill>
                    )}
                    {reward.requiresApproval && <Pill tone="warn">{t('catalogue.approval')}</Pill>}
                  </>
                }
                meta={
                  <span className={numericFontClass(locale)}>
                    <bdi>{formatKudos(reward.cost, locale)}</bdi>
                    <span aria-hidden="true"> · </span>
                    {t(`catalogue.category.${reward.category}`)}
                    <span aria-hidden="true"> · </span>
                    {reward.stock === null
                      ? t('catalogue.unlimited')
                      : t('catalogue.inStock', { count: reward.stock })}
                  </span>
                }
                actions={
                  <>
                    <Button size="sm" onClick={() => openEdit(reward)}>
                      {t('labels.edit')}
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={!reward.isActive || retire.isPending}
                      onClick={() => {
                        retire.mutate(reward.id);
                        toast(t('catalogue.retired'), { tone: 'neutral' });
                      }}
                    >
                      {t('catalogue.retire')}
                    </Button>
                  </>
                }
              />
            ))}
          </ul>
        )}
      </div>

      <EditorSheet
        open={draft !== null}
        title={editing ? t('catalogue.editTitle') : t('catalogue.newTitle')}
        subtitle={t('catalogue.editorSubtitle')}
        onClose={() => setDraft(null)}
        onSave={() => void save()}
        saving={saving}
        error={error}
      >
        {draft && (
          <>
            <Field
              label={t('catalogue.field.slug')}
              hint={editing ? t('catalogue.slugLocked') : t('labels.slugHint')}
            >
              <TextInput
                value={draft.slug}
                mono
                dir="ltr"
                disabled={editing !== null}
                placeholder="lunch-voucher"
                onChange={(slug) => setDraft({ ...draft, slug })}
              />
            </Field>

            <Field label={t('catalogue.field.title')}>
              <I18nInput value={draft.title} onChange={(title) => setDraft({ ...draft, title })} />
            </Field>

            <Field label={t('catalogue.field.description')}>
              <I18nInput
                multiline
                value={draft.description}
                onChange={(description) => setDraft({ ...draft, description })}
              />
            </Field>

            <Field label={t('catalogue.field.cost')} flag={<MoneyFlag />}>
              <NumberInput
                value={draft.cost}
                min={1}
                step={5}
                onChange={(cost) => setDraft({ ...draft, cost: cost ?? 1 })}
                suffix="ᵏ"
              />
            </Field>

            <Field label={t('catalogue.field.category')} hint={t('catalogue.categoryHint')}>
              <Select
                value={draft.category}
                onChange={(category) => setDraft({ ...draft, category })}
                options={CATEGORIES.map((value) => ({
                  value,
                  label: t(`catalogue.category.${value}`),
                }))}
              />
            </Field>

            <Field label={t('catalogue.field.vendor')} hint={t('catalogue.vendorHint')}>
              <Select
                value={draft.vendorId ?? ''}
                onChange={(vendorId) =>
                  setDraft(applyVendorDefaults(vendorId === '' ? null : vendorId, draft))
                }
                options={[
                  { value: '', label: t('catalogue.noVendor') },
                  ...(vendors.data ?? []).map((v) => ({
                    value: v.id,
                    label: v.name[locale] || v.name.en,
                  })),
                ]}
              />
            </Field>

            <Field label={t('catalogue.field.fulfilment')} hint={t('catalogue.fulfilmentHint')}>
              <Select
                value={draft.fulfillmentType}
                onChange={(fulfillmentType) => setDraft({ ...draft, fulfillmentType })}
                options={FULFILMENTS.map((value) => ({
                  value,
                  label: t(`catalogue.fulfilment.${value}`),
                }))}
              />
            </Field>

            <Toggle
              checked={draft.requiresApproval}
              onChange={(requiresApproval) => setDraft({ ...draft, requiresApproval })}
              label={t('catalogue.field.approval')}
              hint={t('catalogue.approvalHint')}
            />

            {incoherent && (
              <p role="alert" className="rounded-card border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-sm text-danger">
                {t('catalogue.incoherent')}
              </p>
            )}

            <Field label={t('catalogue.field.stock')} hint={t('catalogue.stockHint')}>
              <NumberInput
                value={draft.stock}
                min={0}
                nullable
                onChange={(stock) => setDraft({ ...draft, stock })}
              />
            </Field>

            <Field label={t('catalogue.field.dailyLimit')} hint={t('catalogue.dailyLimitHint')}>
              <NumberInput
                value={draft.dailyLimitPerUser}
                min={1}
                nullable
                onChange={(dailyLimitPerUser) => setDraft({ ...draft, dailyLimitPerUser })}
              />
            </Field>

            {draft.fulfillmentType === 'INSTANT_VOUCHER' && (
              <Field label={t('catalogue.field.ttl')} hint={t('catalogue.ttlHint')}>
                <NumberInput
                  value={draft.voucherTtlMinutes}
                  min={1}
                  max={1440}
                  nullable
                  onChange={(voucherTtlMinutes) => setDraft({ ...draft, voucherTtlMinutes })}
                  suffix={t('catalogue.minutes')}
                />
              </Field>
            )}

            <Field label={t('catalogue.field.eta')} hint={t('catalogue.etaHint')}>
              <NumberInput
                value={draft.etaDays}
                min={0}
                nullable
                onChange={(etaDays) => setDraft({ ...draft, etaDays })}
                suffix={t('catalogue.days')}
              />
            </Field>

            <Toggle
              checked={draft.isActive}
              onChange={(isActive) => setDraft({ ...draft, isActive })}
              label={t('catalogue.field.active')}
              hint={t('catalogue.activeHint')}
            />

            <div className="rounded-card border border-dashed border-line-input px-4 py-3.5">
              <p className="label-caps mb-1.5">{t('catalogue.preview')}</p>
              <p className="text-md font-semibold text-ink">
                {draft.title[locale] || draft.title.en || t('catalogue.untitled')}
              </p>
              <p className={cn('mt-0.5 text-sm text-muted-2', numericFontClass(locale))}>
                <bdi>{formatKudos(draft.cost, locale)}</bdi>
                <span aria-hidden="true"> · </span>
                {draft.fulfillmentType === 'INSTANT_VOUCHER'
                  ? t('catalogue.previewInstant')
                  : draft.requiresApproval
                    ? t('catalogue.previewApproval')
                    : t('catalogue.previewDirect')}
                {draft.stock !== null && (
                  <>
                    <span aria-hidden="true"> · </span>
                    {t('catalogue.inStock', { count: formatNumber(draft.stock, locale) })}
                  </>
                )}
              </p>
            </div>

            {!valid && !incoherent && (
              <p className="text-sm text-muted-2">{t('labels.incomplete')}</p>
            )}
          </>
        )}
      </EditorSheet>
    </div>
  );
}

/**
 * The stepper, shared with the settings screen.
 *
 * Two 32px square buttons and a value between them — no free-text input, and
 * that is on purpose for a money field. A text box invites a paste, and a pasted
 * "1000" where "100" was meant is a mistake nobody sees until the month closes.
 * Stepping to a wrong number takes deliberate effort.
 */
export function Stepper({
  value,
  step,
  min = 0,
  busy = false,
  label,
  suffix,
  onChange,
}: {
  value: number;
  step: number;
  min?: number;
  busy?: boolean;
  label: string;
  suffix?: 'kudos';
  onChange: (next: number) => void;
}) {
  const locale = useLocale();
  const mono = numericFontClass(locale);
  const [draft, setDraft] = useState<string | null>(null);

  /**
   * Commits a typed value, or discards it.
   *
   * Anything that does not parse to a number at or above `min` is dropped and
   * the box falls back to the committed value — an out-of-range entry is a typo,
   * and clamping it silently would set a number nobody chose.
   */
  function commit(text: string | null): void {
    if (text === null) return;
    const parsed = Number(toLatinDigits(text).replace(/[^\d-]/g, ''));
    if (!Number.isFinite(parsed) || parsed < min) return;
    if (parsed !== value) onChange(parsed);
  }

  const button =
    'pressable grid size-8 place-items-center rounded-lg border border-line-input bg-surface text-ink disabled:text-muted-4';

  return (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        className={button}
        disabled={busy || value - step < min}
        aria-label={`${label} −`}
        onClick={() => onChange(value - step)}
      >
        −
      </button>
      {/*
        TYPEABLE, and it had to become so once the step dropped to 1.

        This was a `<span>`, so the buttons were the only way to move it. At a
        step of 25 that was survivable; at 1, taking the monthly allowance from
        500 to 1000 is five hundred clicks. The smaller step is right — a bound
        of 32 has to be reachable — but it only pays off if the number can also
        be typed.

        The draft is held locally and committed on blur or Enter, for the same
        reason the date field's year had to be: deriving the displayed text from
        the prop on every keystroke means a half-deleted number is out of range,
        never emitted, and snapped back before it can be finished.

        Persian digits are accepted as well as Latin, because that is what the
        field DISPLAYS in Persian — a box you cannot retype what it just showed
        you is worse than one that was never editable.
      */}
      <input
        type="text"
        inputMode="numeric"
        aria-label={label}
        disabled={busy}
        value={draft ?? (suffix === 'kudos' ? formatKudos(value, locale) : formatNumber(value, locale))}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          commit(draft);
          setDraft(null);
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          commit(draft);
          setDraft(null);
          event.currentTarget.blur();
        }}
        className={cn(
          'field w-[74px] px-1 py-1 text-center text-lg font-medium text-ink',
          mono,
        )}
      />
      <button
        type="button"
        className={button}
        disabled={busy}
        aria-label={`${label} +`}
        onClick={() => onChange(value + step)}
      >
        +
      </button>
    </div>
  );
}
