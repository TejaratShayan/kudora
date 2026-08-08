import { useTranslation } from 'react-i18next';

import { Card } from '@/components/primitives/Card';
import { Button } from '@/components/primitives/Button';
import { Skeleton } from '@/components/primitives/Skeleton';
import { toast } from '@/components/primitives/Toast';
import { LoadFailed } from '@/app/ErrorBoundary';
import { useAdminVendors, useRetireAdminVendor, useUpdateAdminVendor } from '@/data/queries';
import { useLocale } from '@/stores/ui';
import type { AdminVendorDto } from '@/data/types';

/**
 * Suppliers (feature 1).
 *
 * The screen exists to make one thing obvious: the company café is a ROW here, not a
 * branch in the code. Add a second counter, an external gift-card provider or a
 * charity partner and the storefront gains a filter — no deploy involved.
 *
 * TWO RULES SURFACED IN THE COPY, because an admin will otherwise assume the
 * opposite of both:
 *
 *  - Retiring hides a supplier from the storefront. It never deletes one that has
 *    rewards, because `Redemption.rewardId` is required and removing the supplier
 *    would put a hole in redemption history. Only a supplier that has never supplied
 *    anything is actually removed, and the button says which will happen.
 *  - The `default*` values are a TEMPLATE for the reward form. They are copied when a
 *    reward is created and never read again, so changing them here cannot rewrite the
 *    terms of a request already sitting in the approval queue.
 */
export function VendorsPanel({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation();
  const query = useAdminVendors();

  if (query.isPending) return <Skeleton className="h-64 w-full rounded-card" />;
  if (query.isError || !query.data) return <LoadFailed onRetry={() => void query.refetch()} />;

  return (
    <Card as="section" className="p-5">
      <p className="text-text-muted text-sm">{t('admin.vendorsIntro')}</p>

      <ul className="divide-border mt-4 divide-y">
        {query.data.map((vendor) => (
          <VendorRow key={vendor.id} vendor={vendor} canEdit={canEdit} />
        ))}
      </ul>

      <p className="text-text-muted mt-4 text-xs">{t('admin.vendorRetireHelp')}</p>
    </Card>
  );
}

function VendorRow({ vendor, canEdit }: { vendor: AdminVendorDto; canEdit: boolean }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const update = useUpdateAdminVendor();
  const retire = useRetireAdminVendor();

  const onError = (error: unknown) =>
    toast(error instanceof Error ? error.message : t('admin.saveFailed'));

  const supplies = vendor._count.rewards;

  return (
    <li className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="text-text truncate text-sm font-medium">
          {vendor.name[locale] || vendor.name.en}
        </p>
        <p className="text-text-muted text-xs">
          {t('admin.vendorSupplies', { count: supplies })}
          {!vendor.isActive && ` · ${t('admin.vendorRetired')}`}
          {vendor.contactEmail !== null && ` · ${vendor.contactEmail}`}
        </p>
        {vendor.defaultFulfillmentType !== null && (
          <p className="text-text-faint mt-0.5 text-xs">
            {t('admin.vendorTemplate', { type: vendor.defaultFulfillmentType })}
          </p>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {canEdit && vendor.isActive && (
          <Button
            size="sm"
            variant="ghost"
            busy={retire.isPending}
            onClick={() =>
              retire.mutate(vendor.id, {
                // The response says which of the two things happened, so the toast
                // can too — "retired" and "removed" are not the same reassurance.
                onSuccess: ({ deleted }) =>
                  toast(deleted ? t('admin.vendorDeleted') : t('admin.vendorRetiredToast')),
                onError,
              })
            }
          >
            {supplies > 0 ? t('admin.vendorRetire') : t('admin.vendorDelete')}
          </Button>
        )}

        {canEdit && !vendor.isActive && (
          <Button
            size="sm"
            variant="secondary"
            busy={update.isPending}
            onClick={() =>
              update.mutate({ id: vendor.id, input: { isActive: true } }, { onError })
            }
          >
            {t('admin.vendorReactivate')}
          </Button>
        )}
      </div>
    </li>
  );
}
