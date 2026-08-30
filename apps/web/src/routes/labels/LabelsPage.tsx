import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { useLocale } from '@/stores/ui';
import { formatNumber, numericFontClass } from '@/lib/format';
import { Button } from '@/components/primitives/Button';
import { NavIcon } from '@/components/shell/NavIcon';
import { PageHeader } from '@/components/primitives/PageHeader';
import { FeedSkeleton } from '@/components/primitives/Skeleton';
import { TagChip } from '@/components/primitives/TagChip';
import { toast } from '@/components/primitives/Toast';
import {
  ConfigRow,
  EditorSheet,
  Field,
  I18nInput,
  MoneyFlag,
  NumberInput,
  Pill,
  TextInput,
  Toggle,
} from '@/components/primitives/form';
import { tagKeyFor } from '@/lib/tag-tint';
import {
  useAdminTags,
  useCreateAdminTag,
  useRetireAdminTag,
  useUpdateAdminTag,
} from '@/data/queries';
import type { AdminTagDto } from '@/data/types';
import { EmojiPicker } from '@/components/primitives/EmojiPicker';

interface Draft {
  slug: string;
  label: { en: string; fa: string };
  icon: string;
  multiplier: number;
  suggestedAmount: number | null;
  isActive: boolean;
  sortOrder: number;
}

const BLANK: Draft = {
  slug: '',
  label: { en: '', fa: '' },
  icon: '⭐',
  multiplier: 1,
  suggestedAmount: null,
  isActive: true,
  sortOrder: 0,
};

/**
 * Labels — the words people pick when they thank somebody.
 *
 * This is the most consequential configuration screen in the product and the
 * least obviously so. The label list is the company's own statement of what it
 * values, and the multiplier is a lever that makes one kind of work literally
 * worth more than another. Both belong to whoever runs the programme, not to
 * whoever last deployed.
 *
 * Note what cannot be done here: DELETE. A label is part of a sentence somebody
 * wrote about a colleague two years ago, so retiring removes it from the give
 * flow and leaves every recognition that carries it exactly as it was.
 */
export default function LabelsPage() {
  const { t } = useTranslation();
  const locale = useLocale();

  const tags = useAdminTags();
  const create = useCreateAdminTag();
  const update = useUpdateAdminTag();
  const retire = useRetireAdminTag();

  const [editing, setEditing] = useState<AdminTagDto | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);

  const rows = [...(tags.data ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
  const saving = create.isPending || update.isPending;

  function openNew(): void {
    setEditing(null);
    setDraft({ ...BLANK, sortOrder: rows.length });
    setError(null);
  }

  function openEdit(tag: AdminTagDto): void {
    setEditing(tag);
    setDraft({
      slug: tag.slug,
      label: { en: tag.label.en, fa: tag.label.fa },
      icon: tag.icon,
      multiplier: tag.multiplierBps / 10000,
      suggestedAmount: tag.suggestedAmount,
      isActive: tag.isActive,
      sortOrder: tag.sortOrder,
    });
    setError(null);
  }

  async function save(): Promise<void> {
    if (!draft) return;
    setError(null);

    const multiplierBps = Math.round(draft.multiplier * 10000);

    try {
      if (editing) {
        // The slug is absent from the update on purpose — it is referenced by
        // saved filters and analytics, and renaming it in place breaks both.
        await update.mutateAsync({
          id: editing.id,
          input: {
            label: draft.label,
            icon: draft.icon,
            multiplierBps,
            suggestedAmount: draft.suggestedAmount,
            isActive: draft.isActive,
            sortOrder: draft.sortOrder,
          },
        });
      } else {
        await create.mutateAsync({
          slug: draft.slug.trim(),
          label: draft.label,
          icon: draft.icon,
          /**
           * A hex is sent because the API's column wants one, and the UI ignores
           * it: colour is derived from the slug so that every label lands on a
           * pair known to clear AA. An admin cannot pick an illegible tag.
           */
          color: '#2f8f6b',
          multiplierBps,
          suggestedAmount: draft.suggestedAmount,
          isActive: draft.isActive,
          sortOrder: draft.sortOrder,
        });
      }
      toast(t('labels.saved'), { tone: 'accent' });
      setDraft(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('errors.loadFailed'));
    }
  }

  const valid =
    draft !== null &&
    draft.label.en.trim().length > 0 &&
    draft.label.fa.trim().length > 0 &&
    (editing !== null || /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(draft.slug.trim()));

  return (
    <div className="page-shell screen-enter max-w-[820px]">
      <PageHeader
        title={t('labels.title')}
        subtitle={t('labels.subtitle')}
        action={
          <Button variant="primary" iconStart={<NavIcon name="plus" size={16} />} onClick={openNew}>
            {t('labels.new')}
          </Button>
        }
      />

      <div className="mt-6">
        {tags.isPending ? (
          <FeedSkeleton count={4} />
        ) : (
          <ul className="flex flex-col gap-2.5">
            {rows.map((tag) => (
              <ConfigRow
                key={tag.id}
                dimmed={!tag.isActive}
                title={
                  <span className="flex items-center gap-2">
                    <TagChip tag={tag} showMultiplier />
                  </span>
                }
                badges={
                  <>
                    {!tag.isActive && <Pill>{t('labels.retired')}</Pill>}
                    {tag.multiplierBps !== 10000 && <Pill tone="warn">{t('labels.weighted')}</Pill>}
                  </>
                }
                meta={
                  <span className={numericFontClass(locale)}>
                    {tag.slug}
                    <span aria-hidden="true"> · </span>
                    {t('labels.usedIn', { count: tag._count.recognitions })}
                  </span>
                }
                actions={
                  <>
                    <Button size="sm" onClick={() => openEdit(tag)}>
                      {t('labels.edit')}
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={!tag.isActive || retire.isPending}
                      onClick={() => {
                        retire.mutate(tag.id);
                        toast(t('settings.tagRetired'), { tone: 'neutral' });
                      }}
                    >
                      {t('labels.retire')}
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
        title={editing ? t('labels.editTitle') : t('labels.newTitle')}
        subtitle={t('labels.editorSubtitle')}
        onClose={() => setDraft(null)}
        onSave={() => void save()}
        saving={saving}
        error={error}
      >
        {draft && (
          <>
            <Field
              label={t('labels.field.slug')}
              hint={editing ? t('labels.slugLocked') : t('labels.slugHint')}
            >
              <TextInput
                value={draft.slug}
                mono
                dir="ltr"
                disabled={editing !== null}
                placeholder="customer-obsession"
                onChange={(slug) => setDraft({ ...draft, slug })}
              />
            </Field>

            <Field label={t('labels.field.label')}>
              <I18nInput value={draft.label} onChange={(label) => setDraft({ ...draft, label })} />
            </Field>

            <Field label={t('labels.field.icon')} hint={t('labels.iconHint')}>
              {/*
                A picker rather than a text box. The old input also took whatever
                was typed with no grapheme normalisation, so two pasted emoji
                were stored and rendered wherever the tag appeared; the picker
                can only ever emit one.
              */}
              <EmojiPicker
                value={draft.icon}
                mode="one"
                label={t('labels.field.icon')}
                onPick={(icon) => setDraft({ ...draft, icon })}
              />
            </Field>

            <Field
              label={t('labels.field.multiplier')}
              hint={t('labels.multiplierHint')}
              flag={<MoneyFlag />}
            >
              <NumberInput
                value={draft.multiplier}
                min={1}
                max={5}
                step={0.25}
                onChange={(multiplier) => setDraft({ ...draft, multiplier: multiplier ?? 1 })}
                suffix="×"
              />
            </Field>

            <Field label={t('labels.field.suggested')} hint={t('labels.suggestedHint')}>
              <NumberInput
                value={draft.suggestedAmount}
                min={1}
                nullable
                onChange={(suggestedAmount) => setDraft({ ...draft, suggestedAmount })}
                suffix="ᵏ"
              />
            </Field>

            <Toggle
              checked={draft.isActive}
              onChange={(isActive) => setDraft({ ...draft, isActive })}
              label={t('labels.field.active')}
              hint={t('labels.activeHint')}
            />

            {/*
              A live preview, because the chip is the thing being configured and
              the fields above are only a description of it. It also shows which
              colour pair the slug resolves to, which is otherwise invisible
              until the label appears on somebody's wall.
            */}
            <div className="rounded-card border border-dashed border-line-input px-4 py-3.5">
              <p className="label-caps mb-2">{t('labels.preview')}</p>
              <TagChip
                tag={{
                  id: 'preview',
                  slug: draft.slug || 'preview',
                  label: draft.label,
                  description: null,
                  icon: draft.icon,
                  color: '#2f8f6b',
                  multiplierBps: Math.round(draft.multiplier * 10000),
                  isActive: true,
                  sortOrder: 0,
                }}
                showMultiplier
              />
              <p className={cn('mt-2 text-xs text-muted-2', numericFontClass(locale))}>
                {t('labels.previewPalette', { name: tagKeyFor(draft.slug || 'preview') })}
                {draft.multiplier !== 1 && (
                  <>
                    {' · '}
                    {t('labels.previewWorth', {
                      amount: formatNumber(Math.round(50 * draft.multiplier), locale),
                    })}
                  </>
                )}
              </p>
            </div>

            {!valid && <p className="text-sm text-muted-2">{t('labels.incomplete')}</p>}
          </>
        )}
      </EditorSheet>
    </div>
  );
}
