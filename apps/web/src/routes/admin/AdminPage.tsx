import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { EmptyState } from '@/components/primitives/EmptyState';
import { Skeleton } from '@/components/primitives/Skeleton';
import { useMe } from '@/data/queries';
import { AllowancePanel } from './AllowancePanel';
import { LabelsPanel } from './LabelsPanel';
import { QueuePanel } from './QueuePanel';
import { RewardsPanel } from './RewardsPanel';
import { SettingsPanel } from './SettingsPanel';
import { VendorsPanel } from './VendorsPanel';

type Tab = 'settings' | 'queue' | 'allowance' | 'labels' | 'rewards' | 'vendors';

/**
 * The admin screen (feature 3).
 *
 * The role check here is a COURTESY, not a control. The server enforces
 * SUPER_ADMIN on every write and HR_ADMIN on every read, and it would do so if this
 * component rendered every button to everybody. What the check buys is that a
 * TEAM_LEAD does not see a screen full of inputs that all fail — which reads as a
 * broken product rather than as a boundary.
 *
 * Hence `canEdit` threaded into each panel rather than hiding the screen from
 * HR_ADMIN: they legitimately read these values to answer questions about them, and
 * a read-only view of the real numbers is far more useful than being told to ask
 * someone else.
 */
export default function AdminPage() {
  const { t } = useTranslation();
  const { data: me, isPending } = useMe();
  const [tab, setTab] = useState<Tab>('queue');

  if (isPending) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-8">
        <Skeleton className="h-72 w-full rounded-card" />
      </div>
    );
  }

  const roles = me?.user.roles ?? [];
  const isSuperAdmin = roles.includes('SUPER_ADMIN');
  const canRead = isSuperAdmin || roles.includes('HR_ADMIN');

  if (!canRead) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-8">
        <EmptyState title={t('admin.forbidden')} body={t('admin.forbiddenBody')} />
      </div>
    );
  }

  const tabs: Array<{ id: Tab; label: string }> = [
    // First, because it is the only tab with people waiting on the other end.
    { id: 'queue', label: t('admin.tabQueue') },
    { id: 'settings', label: t('admin.tabSettings') },
    { id: 'allowance', label: t('admin.tabAllowance') },
    { id: 'labels', label: t('admin.tabLabels') },
    { id: 'rewards', label: t('admin.tabRewards') },
    { id: 'vendors', label: t('admin.tabVendors') },
  ];

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <header className="mb-6">
        <h1 className="font-display text-2xl text-text">{t('admin.title')}</h1>
        <p className="text-text-muted mt-1 text-sm">{t('admin.subtitle')}</p>
      </header>

      {/* A tablist rather than routes: the three panels are one task, and an admin
          comparing a rule against a label should not lose their place to do it. */}
      <div role="tablist" className="border-border mb-6 flex gap-1 border-b">
        {tabs.map(({ id, label }) => (
          <button
            key={id}
            role="tab"
            type="button"
            aria-selected={tab === id}
            className={cn(
              'rounded-t-chip px-4 py-2 text-sm transition-colors',
              tab === id
                ? 'text-text border-marigold border-b-2'
                : 'text-text-muted hover:text-text border-b-2 border-transparent',
            )}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'queue' && <QueuePanel canDecide={canRead} />}
      {tab === 'settings' && <SettingsPanel canEdit={isSuperAdmin} />}
      {tab === 'allowance' && <AllowancePanel />}
      {tab === 'labels' && <LabelsPanel canEdit={isSuperAdmin} />}
      {tab === 'rewards' && <RewardsPanel canEdit={isSuperAdmin} />}
      {tab === 'vendors' && <VendorsPanel canEdit={isSuperAdmin} />}
    </div>
  );
}
