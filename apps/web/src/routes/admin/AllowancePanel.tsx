import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Card } from '@/components/primitives/Card';
import { Button } from '@/components/primitives/Button';
import { Skeleton } from '@/components/primitives/Skeleton';
import { toast } from '@/components/primitives/Toast';
import { LoadFailed } from '@/app/ErrorBoundary';
import {
  useAdminAllowance,
  useAllowancePreview,
  useClearAllowanceOverride,
  useUserSearch,
} from '@/data/queries';
import { useLocale } from '@/stores/ui';
import { formatKudos } from '@/lib/format';
import type { AllowanceTier } from '@/data/types';

/**
 * Who gets how much, and why.
 *
 * The "why" is the point of this screen. Allowance resolves through four tiers, and
 * an admin looking at a rule table cannot tell which one won for any given person —
 * so they add a department rule, see no change, and delete the role rule that was
 * legitimately winning. The resolved answer comes from the server (`previewAllowance`)
 * rather than being re-derived here, because a second implementation of the
 * precedence would eventually disagree with the first, and the one on screen is the
 * one people would trust.
 */
export function AllowancePanel() {
  const { t } = useTranslation();
  const locale = useLocale();
  const query = useAdminAllowance();
  const clearOverride = useClearAllowanceOverride();

  if (query.isPending) return <Skeleton className="h-64 w-full rounded-card" />;
  if (query.isError || !query.data) return <LoadFailed onRetry={() => void query.refetch()} />;

  const { companyDefault, rules, overrides } = query.data;

  return (
    <div className="space-y-6">
      <Card as="section" className="p-5">
        <h2 className="font-display text-lg text-text">{t('admin.companyDefault')}</h2>
        <p className="text-text-muted mt-1 text-sm">{t('admin.resolutionOrder')}</p>
        <p className="mt-3 text-3xl tabular-nums text-text">
          <bdi>{formatKudos(companyDefault, locale)}</bdi>
        </p>
      </Card>

      <WhoGetsWhat />

      <Card as="section" className="p-5">
        <h2 className="font-display text-lg text-text">{t('admin.rules')}</h2>

        {rules.length === 0 ? (
          <p className="text-text-muted mt-3 text-sm">{t('admin.rulesEmpty')}</p>
        ) : (
          <ul className="divide-border mt-3 divide-y">
            {rules.map((rule) => (
              <li key={rule.id} className="flex items-center justify-between gap-4 py-3">
                <div className="min-w-0">
                  <p className="text-text text-sm">
                    {[rule.role, rule.department?.name[locale]].filter(Boolean).join(' · ')}
                  </p>
                  {!rule.isActive && (
                    <span className="text-text-muted text-xs">{t('admin.ruleInactive')}</span>
                  )}
                </div>
                <span className="text-text shrink-0 tabular-nums text-sm">
                  <bdi>{formatKudos(rule.amount, locale)}</bdi>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card as="section" className="p-5">
        <h2 className="font-display text-lg text-text">{t('admin.overrides')}</h2>

        {overrides.length === 0 ? (
          <p className="text-text-muted mt-3 text-sm">{t('admin.overridesEmpty')}</p>
        ) : (
          <ul className="divide-border mt-3 divide-y">
            {overrides.map((override) => (
              <li key={override.id} className="flex items-start justify-between gap-4 py-3">
                <div className="min-w-0">
                  <p className="text-text text-sm font-medium">{override.user.displayName}</p>
                  {/* The reason is mandatory server-side precisely so it can be
                      shown here — an exception nobody can explain is a mistake. */}
                  <p className="text-text-muted mt-0.5 text-sm">{override.reason}</p>
                </div>

                <div className="flex shrink-0 items-center gap-3">
                  <span className="text-text tabular-nums text-sm">
                    <bdi>{formatKudos(override.amount, locale)}</bdi>
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    busy={clearOverride.isPending}
                    onClick={() =>
                      clearOverride.mutate(override.userId, {
                        onError: (error: unknown) =>
                          toast(error instanceof Error ? error.message : t('admin.saveFailed')),
                      })
                    }
                  >
                    {t('admin.overrideRemove')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

const TIER_KEY: Record<AllowanceTier, string> = {
  USER: 'admin.tierUser',
  ROLE_AND_DEPARTMENT: 'admin.tierRoleAndDepartment',
  ROLE: 'admin.tierRole',
  DEPARTMENT: 'admin.tierDepartment',
  DEFAULT: 'admin.tierDefault',
};

/** Pick a person, see the number they will actually be granted and which rule won. */
function WhoGetsWhat() {
  const { t } = useTranslation();
  const locale = useLocale();
  const [term, setTerm] = useState('');
  const [selected, setSelected] = useState<string | null>(null);

  const search = useUserSearch(term, term.trim().length >= 2);
  const preview = useAllowancePreview(selected);

  return (
    <Card as="section" className="p-5">
      <h2 className="font-display text-lg text-text">{t('admin.tabAllowance')}</h2>

      <input
        type="search"
        className="bg-surface border-border text-text focus:border-border-strong mt-3 w-full rounded-chip border px-3 py-2 text-sm focus:outline-none"
        placeholder={t('common.search')}
        value={term}
        onChange={(e) => {
          setTerm(e.target.value);
          setSelected(null);
        }}
      />

      {selected === null && search.data && search.data.length > 0 && (
        <ul className="border-border mt-2 max-h-48 overflow-y-auto rounded-chip border">
          {search.data.map((user) => (
            <li key={user.id}>
              <button
                type="button"
                className="hover:bg-sunken text-text w-full px-3 py-2 text-start text-sm"
                onClick={() => setSelected(user.id)}
              >
                {user.displayName}
              </button>
            </li>
          ))}
        </ul>
      )}

      {preview.data && (
        <div className="bg-sunken mt-4 rounded-card p-4">
          <p className="text-text text-sm font-medium">{preview.data.user.displayName}</p>
          <p className="text-text mt-1 text-2xl tabular-nums">
            <bdi>{formatKudos(preview.data.amount, locale)}</bdi>
          </p>
          <p className="text-text-muted mt-1 text-sm">{t(TIER_KEY[preview.data.tier])}</p>
          {preview.data.reason && (
            <p className="text-text-muted mt-1 text-sm">{preview.data.reason}</p>
          )}
        </div>
      )}
    </Card>
  );
}
