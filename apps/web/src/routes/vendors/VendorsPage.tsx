import { useState } from 'react';
import { useTranslation } from 'react-i18next';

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
    </div>
  );
}
