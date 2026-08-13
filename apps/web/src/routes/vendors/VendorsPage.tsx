import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { isValidSheba, normaliseSheba } from '@kudora/shared';

import { Bidi } from '@/components/primitives/Bidi';
import { cn } from '@/lib/cn';
import { numericFontClass } from '@/lib/format';
import { useLocale } from '@/stores/ui';
import { Button } from '@/components/primitives/Button';
import { PageHeader } from '@/components/primitives/PageHeader';
import { FeedSkeleton } from '@/components/primitives/Skeleton';
import { toast } from '@/components/primitives/Toast';
import {
  ConfigRow,
  EditorSheet,
  Field,
  I18nInput,
  NumberInput,
  Pill,
  Select,
  TextInput,
  Toggle,
} from '@/components/primitives/form';
import {
  useAdminVendors,
  useCreateAdminVendor,
  useRetireAdminVendor,
  useUpdateAdminVendor,
  useUpdateVendorBank,
  useUserSearch,
  useVendorOperator,
} from '@/data/queries';
import type { AdminVendorDto, FulfillmentType } from '@/data/types';

interface Draft {
  slug: string;
  name: { en: string; fa: string };
  contactEmail: string;
  contactPhone: string;
  defaultFulfillmentType: FulfillmentType | '';
  defaultRequiresApproval: boolean;
  defaultVoucherTtlMinutes: number | null;
  isActive: boolean;
}

const BLANK: Draft = {
  slug: '',
  name: { en: '', fa: '' },
  contactEmail: '',
  contactPhone: '',
  defaultFulfillmentType: '',
  defaultRequiresApproval: true,
  defaultVoucherTtlMinutes: null,
  isActive: true,
};

/**
 * Suppliers — who provides a reward, and what a reward from them looks like by
 * default.
 *
 * The defaults are the reason this screen is worth having rather than a text
 * field on each reward. The café supplies instant vouchers that expire in
 * fifteen minutes and need no approval; setting that once here means the next
 * café item somebody adds inherits all three instead of being configured by
 * hand and wrong in one of them.
 *
 * Retiring behaves the way the API does: a supplier that has ever supplied
 * anything is retired, never deleted, because deleting one would orphan the
 * rewards people have already redeemed against it.
 */
/**
 * Bank account and counter staff, in a drawer of their own.
 *
 * Separate from the main vendor form because changing where a supplier's money
 * goes is a different kind of edit from changing its logo — it is SUPER_ADMIN
 * only on the server, it carries its own audit entry, and putting it behind one
 * more click is the cheapest possible guard against an absent-minded save.
 */
function BankingDrawer({ vendor, onClose }: { vendor: AdminVendorDto; onClose: () => void }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const mono = numericFontClass(locale);
  const saveBank = useUpdateVendorBank();
  const operator = useVendorOperator();
  // The picker searches rather than listing everyone: the roster is 72 people
  // today and a select of every employee stops being usable long before it
  // stops being possible.
  const [query, setQuery] = useState('');
  const people = useUserSearch(query, query.trim().length >= 2);

  const [holder, setHolder] = useState(vendor.bankAccountHolder ?? '');
  const [iban, setIban] = useState(vendor.bankIban ?? '');
  const [bankName, setBankName] = useState(vendor.bankName ?? '');

  const shebaOk = iban.trim() === '' || isValidSheba(iban);

  async function save(): Promise<void> {
    try {
      await saveBank.mutateAsync({
        vendorId: vendor.id,
        input: {
          bankAccountHolder: holder.trim() === '' ? null : holder.trim(),
          bankIban: iban.trim() === '' ? null : normaliseSheba(iban),
          bankName: bankName.trim() === '' ? null : bankName.trim(),
        },
      });
      toast(t('payouts.bank.saved'), { tone: 'accent' });
      onClose();
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), { tone: 'danger' });
    }
  }

  return (
    <EditorSheet
      open
      title={vendor.name[locale] || vendor.name.en}
      subtitle={t('payouts.bank.title')}
      onClose={onClose}
      onSave={() => void save()}
      saving={saveBank.isPending}
      saveLabel={t('payouts.bank.save')}
      error={shebaOk ? null : t('payouts.bank.invalid')}
    >
      <section>
        <h3 className="text-md font-bold text-ink">{t('payouts.bank.title')}</h3>
        <label className="mt-3 block text-sm font-semibold text-ink">
          {t('payouts.bank.holder')}
          <input
            className="field mt-1 w-full"
            value={holder}
            onChange={(event) => setHolder(event.target.value)}
          />
        </label>
        <label className="mt-3 block text-sm font-semibold text-ink">
          {t('payouts.bank.iban')}
          <input
            className={cn('field mt-1 w-full', mono)}
            dir="ltr"
            value={iban}
            onChange={(event) => setIban(event.target.value)}
            placeholder="IR________________________"
          />
        </label>
        <p className={cn('mt-1 text-sm', shebaOk ? 'text-muted' : 'text-danger')}>
          {shebaOk ? t('payouts.bank.hint') : t('payouts.bank.invalid')}
        </p>
        <label className="mt-3 block text-sm font-semibold text-ink">
          {t('payouts.bank.bankName')}
          <input
            className="field mt-1 w-full"
            value={bankName}
            onChange={(event) => setBankName(event.target.value)}
          />
        </label>
      </section>

      <section className="mt-6 border-t border-line pt-5">
        <h3 className="text-md font-bold text-ink">{t('payouts.operators.title')}</h3>
        <p className="mt-1 text-sm text-muted">{t('payouts.operators.body')}</p>

        {vendor.operators.length === 0 ? (
          <p className="mt-3 text-sm text-muted">{t('payouts.operators.none')}</p>
        ) : (
          <ul className="mt-3 grid gap-1.5">
            {vendor.operators.map((row) => (
              <li
                key={row.id}
                className="flex items-center justify-between gap-3 rounded-panel border border-line px-3 py-2"
              >
                <span className="text-md text-ink"><Bidi>{row.user.displayName}</Bidi></span>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() =>
                    operator.mutate({ vendorId: vendor.id, userId: row.user.id, action: 'remove' })
                  }
                >
                  {t('payouts.operators.remove')}
                </Button>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="flex-1 text-sm font-semibold text-ink">
            {t('payouts.operators.add')}
            <input
              className="field mt-1 w-full"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('give.searchPlaceholder')}
            />
          </label>
        </div>
        {(people.data ?? []).length > 0 && (
          <ul className="mt-2 grid gap-1.5">
            {(people.data ?? []).slice(0, 6).map((person) => (
              <li key={person.id} className="flex items-center justify-between gap-3">
                <span className="text-md text-ink"><Bidi>{person.displayName}</Bidi></span>
                <Button
                  size="sm"
                  disabled={operator.isPending}
                  onClick={() => {
                    operator.mutate({ vendorId: vendor.id, userId: person.id, action: 'add' });
                    setQuery('');
                  }}
                >
                  {t('payouts.operators.add')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </EditorSheet>
  );
}

export default function VendorsPage() {
  const { t } = useTranslation();
  const locale = useLocale();

  const vendors = useAdminVendors();
  const create = useCreateAdminVendor();
  const update = useUpdateAdminVendor();
  const retire = useRetireAdminVendor();

  const [editing, setEditing] = useState<AdminVendorDto | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);

  const rows = [...(vendors.data ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);

  const [banking, setBanking] = useState<AdminVendorDto | null>(null);

  function openEdit(vendor: AdminVendorDto): void {
    setEditing(vendor);
    setDraft({
      slug: vendor.slug,
      name: { en: vendor.name.en, fa: vendor.name.fa },
      contactEmail: vendor.contactEmail ?? '',
      contactPhone: vendor.contactPhone ?? '',
      defaultFulfillmentType: vendor.defaultFulfillmentType ?? '',
      defaultRequiresApproval: vendor.defaultRequiresApproval ?? true,
      defaultVoucherTtlMinutes: vendor.defaultVoucherTtlMinutes,
      isActive: vendor.isActive,
    });
    setError(null);
  }

  async function save(): Promise<void> {
    if (!draft) return;
    setError(null);

    // Empty strings become null. A supplier with `contactEmail: ""` is a
    // supplier whose contact is a blank line in every export that reads it.
    const shared = {
      name: draft.name,
      contactEmail: draft.contactEmail.trim() || null,
      contactPhone: draft.contactPhone.trim() || null,
      isActive: draft.isActive,
      defaultFulfillmentType:
        draft.defaultFulfillmentType === '' ? null : draft.defaultFulfillmentType,
      defaultRequiresApproval: draft.defaultRequiresApproval,
      defaultVoucherTtlMinutes: draft.defaultVoucherTtlMinutes,
    };

    try {
      if (editing) await update.mutateAsync({ id: editing.id, input: shared });
      else await create.mutateAsync({ slug: draft.slug.trim(), ...shared });
      toast(t('vendors.saved'), { tone: 'accent' });
      setDraft(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('errors.loadFailed'));
    }
  }

  const valid =
    draft !== null &&
    draft.name.en.trim().length > 0 &&
    draft.name.fa.trim().length > 0 &&
    (editing !== null || /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(draft.slug.trim()));

  return (
    <div className="page-shell screen-enter max-w-[820px]">
      <PageHeader
        title={t('vendors.title')}
        subtitle={t('vendors.subtitle')}
        action={
          <Button
            variant="primary"
            onClick={() => {
              setEditing(null);
              setDraft({ ...BLANK });
              setError(null);
            }}
          >
            {t('vendors.new')}
          </Button>
        }
      />

      <div className="mt-6">
        {vendors.isPending ? (
          <FeedSkeleton count={3} />
        ) : (
          <ul className="flex flex-col gap-2.5">
            {rows.map((vendor) => (
              <ConfigRow
                key={vendor.id}
                dimmed={!vendor.isActive}
                title={vendor.name[locale] || vendor.name.en}
                badges={
                  <>
                    {!vendor.isActive && <Pill>{t('catalogue.retired')}</Pill>}
                    {vendor.defaultFulfillmentType === 'INSTANT_VOUCHER' && (
                      <Pill tone="accent">{t('catalogue.instant')}</Pill>
                    )}
                  </>
                }
                meta={
                  <>
                    {vendor.slug}
                    <span aria-hidden="true"> · </span>
                    {t('vendors.supplies', { count: vendor._count.rewards })}
                    {vendor.contactEmail && (
                      <>
                        <span aria-hidden="true"> · </span>
                        {vendor.contactEmail}
                      </>
                    )}
                  </>
                }
                actions={
                  <>
                    <Button size="sm" onClick={() => setBanking(vendor)}>
                      {t('payouts.bank.title')}
                    </Button>
                    <Button size="sm" onClick={() => openEdit(vendor)}>
                      {t('labels.edit')}
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={!vendor.isActive || retire.isPending}
                      onClick={() => {
                        retire.mutate(vendor.id);
                        toast(t('vendors.retired'), { tone: 'neutral' });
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
        title={editing ? t('vendors.editTitle') : t('vendors.newTitle')}
        subtitle={t('vendors.editorSubtitle')}
        onClose={() => setDraft(null)}
        onSave={() => void save()}
        saving={create.isPending || update.isPending}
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
                placeholder="company-cafe"
                onChange={(slug) => setDraft({ ...draft, slug })}
              />
            </Field>

            <Field label={t('vendors.field.name')}>
              <I18nInput value={draft.name} onChange={(name) => setDraft({ ...draft, name })} />
            </Field>

            <Field label={t('vendors.field.email')}>
              <TextInput
                value={draft.contactEmail}
                dir="ltr"
                placeholder="supplier@example.com"
                onChange={(contactEmail) => setDraft({ ...draft, contactEmail })}
              />
            </Field>

            <Field label={t('vendors.field.phone')}>
              <TextInput
                value={draft.contactPhone}
                dir="ltr"
                onChange={(contactPhone) => setDraft({ ...draft, contactPhone })}
              />
            </Field>

            <div className="rounded-card border border-line bg-surface px-4 py-4">
              <p className="label-section mb-3">{t('vendors.defaults')}</p>
              <p className="mb-4 max-w-[54ch] text-sm text-muted-2">{t('vendors.defaultsHint')}</p>

              <div className="flex flex-col gap-4">
                <Field label={t('catalogue.field.fulfilment')}>
                  <Select
                    value={draft.defaultFulfillmentType}
                    onChange={(defaultFulfillmentType) =>
                      setDraft({ ...draft, defaultFulfillmentType })
                    }
                    options={[
                      { value: '' as const, label: t('vendors.noDefault') },
                      ...(
                        ['MANUAL', 'DIGITAL_CODE', 'EXTERNAL', 'PAYROLL', 'INSTANT_VOUCHER'] as const
                      ).map((value) => ({ value, label: t(`catalogue.fulfilment.${value}`) })),
                    ]}
                  />
                </Field>

                <Toggle
                  checked={draft.defaultRequiresApproval}
                  onChange={(defaultRequiresApproval) =>
                    setDraft({ ...draft, defaultRequiresApproval })
                  }
                  label={t('catalogue.field.approval')}
                />

                {draft.defaultFulfillmentType === 'INSTANT_VOUCHER' && (
                  <Field label={t('catalogue.field.ttl')}>
                    <NumberInput
                      value={draft.defaultVoucherTtlMinutes}
                      min={1}
                      max={1440}
                      nullable
                      onChange={(defaultVoucherTtlMinutes) =>
                        setDraft({ ...draft, defaultVoucherTtlMinutes })
                      }
                      suffix={t('catalogue.minutes')}
                    />
                  </Field>
                )}
              </div>
            </div>

            <Toggle
              checked={draft.isActive}
              onChange={(isActive) => setDraft({ ...draft, isActive })}
              label={t('catalogue.field.active')}
              hint={t('vendors.activeHint')}
            />

            {!valid && <p className="text-sm text-muted-2">{t('labels.incomplete')}</p>}
          </>
        )}
      </EditorSheet>

      {banking !== null && (
        <BankingDrawer vendor={banking} onClose={() => setBanking(null)} />
      )}
    </div>
  );
}
