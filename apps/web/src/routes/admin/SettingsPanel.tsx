import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { Card } from '@/components/primitives/Card';
import { Button } from '@/components/primitives/Button';
import { toast } from '@/components/primitives/Toast';
import { useAdminSettings, useUpdateAdminSettings } from '@/data/queries';
import { useLocale } from '@/stores/ui';
import { LoadFailed } from '@/app/ErrorBoundary';
import { Skeleton } from '@/components/primitives/Skeleton';
import {
  countPending,
  groupSettings,
  parseSettingInput,
  pendingChanges,
  type Draft,
} from './settings-form';
import type { SettingDto } from '@/data/types';

/**
 * The rules form.
 *
 * IT RENDERS THE SERVER'S REGISTRY rather than a hand-written list of fields. A key
 * added to the API appears here the same day, with its own label, help text and
 * control — and no key can be edited that the server would not accept, because the
 * server's list is the only list.
 *
 * SAVE IS PER GROUP, not per field and not per page. Per field means an admin
 * tightening the minimum and raising the maximum saves an impossible state in
 * between and gets an error for a change they were halfway through making. Per page
 * means one accidental keystroke in Café ships alongside a deliberate change to
 * allowances. A group is the unit an admin actually thinks in.
 */
export function SettingsPanel({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const query = useAdminSettings();
  const update = useUpdateAdminSettings();
  const [draft, setDraft] = useState<Draft>({});

  if (query.isPending) {
    return (
      <div className="space-y-4">
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-56 w-full rounded-card" />
        ))}
      </div>
    );
  }

  if (query.isError || !query.data) {
    return <LoadFailed onRetry={() => void query.refetch()} />;
  }

  const groups = groupSettings(query.data);

  const saveGroup = (settings: SettingDto[]) => {
    const patch = pendingChanges(settings, draft);
    if (Object.keys(patch).length === 0) return;

    update.mutate(patch, {
      onSuccess: () => {
        // Only the keys that were sent are cleared. A half-finished edit in
        // another group must survive saving this one.
        // Rebuilt rather than `delete`d — same intent, and it keeps the object's
        // shape stable instead of forcing it into dictionary mode.
        setDraft((current) =>
          Object.fromEntries(Object.entries(current).filter(([key]) => !(key in patch))),
        );
        toast(t('admin.saved'), { tone: 'giving' });
      },
      onError: (error: unknown) => {
        // The server's message names the field and says why — "The smallest send
        // cannot exceed the largest send". Replacing it with a generic failure
        // would throw away the only part an admin can act on.
        const detail = error instanceof Error ? error.message : '';
        toast(detail ? `${t('admin.saveFailed')} — ${detail}` : t('admin.saveFailed'));
      },
    });
  };

  const discardGroup = (settings: SettingDto[]) => {
    setDraft((current) => {
      const next = { ...current };
      const dropped = new Set(settings.map((s) => s.key));
      return Object.fromEntries(Object.entries(next).filter(([k]) => !dropped.has(k)));
    });
  };

  return (
    <div className="space-y-6">
      {groups.map(({ group, settings }) => {
        const pending = countPending(settings, draft);

        return (
          <Card key={group} as="section" className="p-5">
            <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-lg text-text">
                {t(`admin.group${group.charAt(0).toUpperCase()}${group.slice(1)}`, {
                  defaultValue: group,
                })}
              </h2>

              {pending > 0 && (
                <div className="flex items-center gap-2">
                  <span className="text-sm text-text-muted">
                    {t('admin.unsavedChanges', { count: pending })}
                  </span>
                  <Button size="sm" variant="ghost" onClick={() => discardGroup(settings)}>
                    {t('admin.discard')}
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    busy={update.isPending}
                    onClick={() => saveGroup(settings)}
                  >
                    {t('admin.saveGroup')}
                  </Button>
                </div>
              )}
            </header>

            <ul className="divide-border divide-y">
              {settings.map((setting) => (
                <SettingRow
                  key={setting.key}
                  setting={setting}
                  locale={locale}
                  canEdit={canEdit}
                  draftValue={draft[setting.key]}
                  onChange={(value) =>
                    setDraft((current) => ({ ...current, [setting.key]: value }))
                  }
                />
              ))}
            </ul>
          </Card>
        );
      })}
    </div>
  );
}

interface SettingRowProps {
  setting: SettingDto;
  locale: 'en' | 'fa';
  canEdit: boolean;
  draftValue: unknown;
  onChange: (value: unknown) => void;
}

function SettingRow({ setting, locale, canEdit, draftValue, onChange }: SettingRowProps) {
  const { t } = useTranslation();
  const value = draftValue === undefined ? setting.value : draftValue;

  return (
    <li className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 sm:max-w-md">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-text text-sm font-medium">{setting.label[locale]}</span>

          {setting.isDefault && (
            <span className="text-text-muted border-border rounded-chip border px-2 py-0.5 text-xs">
              {t('admin.usingDefault')}
            </span>
          )}

          {/* Marigold fill always carries ink text — never white. See DESIGN.md. */}
          {setting.affectsMoney && (
            <span className="bg-marigold text-ink rounded-chip px-2 py-0.5 text-xs">
              {t('admin.affectsMoney')}
            </span>
          )}
        </div>

        <p className="text-text-muted mt-1 text-sm">{setting.help[locale]}</p>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <SettingControl setting={setting} value={value} canEdit={canEdit} onChange={onChange} />
        {setting.unit && (
          <span className="text-text-muted text-xs">
            {t(`admin.unit${setting.unit.charAt(0).toUpperCase()}${setting.unit.slice(1)}`, {
              defaultValue: setting.unit,
            })}
          </span>
        )}
      </div>
    </li>
  );
}

function SettingControl({
  setting,
  value,
  canEdit,
  onChange,
}: {
  setting: SettingDto;
  value: unknown;
  canEdit: boolean;
  onChange: (value: unknown) => void;
}) {
  const inputClass = cn(
    'bg-surface border-border text-text rounded-chip border px-3 py-1.5 text-sm',
    'focus:border-border-strong focus:outline-none disabled:opacity-60',
  );

  if (setting.kind === 'boolean') {
    return (
      <label className="flex cursor-pointer items-center gap-2">
        <input
          type="checkbox"
          className="accent-marigold h-4 w-4"
          checked={value === true}
          disabled={!canEdit}
          onChange={(e) => onChange(e.target.checked)}
          aria-label={setting.key}
        />
      </label>
    );
  }

  if (setting.kind === 'json') {
    return (
      <textarea
        className={cn(inputClass, 'font-mono min-h-20 w-64 text-xs')}
        defaultValue={JSON.stringify(setting.value ?? {}, null, 2)}
        disabled={!canEdit}
        onChange={(e) => onChange(parseSettingInput('json', e.target.value))}
        aria-label={setting.key}
      />
    );
  }

  return (
    <input
      type="number"
      // `tabular-nums` so a column of amounts stays aligned while it is edited.
      className={cn(inputClass, 'w-28 text-end tabular-nums')}
      step={setting.kind === 'ratio' ? 0.05 : 1}
      value={typeof value === 'number' ? value : ''}
      disabled={!canEdit}
      onChange={(e) => onChange(parseSettingInput(setting.kind, e.target.value))}
      aria-label={setting.key}
    />
  );
}
