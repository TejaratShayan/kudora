import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { Button } from '@/components/primitives/Button';
import { PageHeader, SectionHeading } from '@/components/primitives/PageHeader';
import { FeedSkeleton } from '@/components/primitives/Skeleton';
import { NavIcon } from '@/components/shell/NavIcon';
import { toast } from '@/components/primitives/Toast';
import { Field, TextInput, Toggle } from '@/components/primitives/form';
import { useModeration, useUpdateModeration } from '@/data/queries';

/**
 * What people may not write, and what they may not throw.
 *
 * Both lists start EMPTY and stay that way until somebody in this company adds
 * to them. A blocklist shipped with the software is a policy nobody agreed to,
 * written by people who do not work here, and the first time it blocks a
 * perfectly ordinary word there is no one to appeal to.
 *
 * Neither list is a moderation system. A determined person routes around a word
 * list in one keystroke; what this is for is the accidental case — somebody
 * venting in a message that will sit on a public wall under their own name for
 * years — and for that it works, because the check happens before they send.
 */
/**
 * The first user-perceived character, not the first code point.
 *
 * `[...'👨‍👩‍👧'][0]` is `'👨'` — spreading a string splits a ZWJ sequence into its
 * parts, so a family emoji would be stored as a man and the ban would never
 * match what somebody actually threw. `Intl.Segmenter` is what knows where a
 * grapheme ends.
 */
const segmenter =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

function firstGrapheme(text: string): string | undefined {
  if (text.length === 0) return undefined;
  if (segmenter) {
    for (const part of segmenter.segment(text)) return part.segment;
    return undefined;
  }
  return Array.from(text)[0];
}

export default function ModerationPage() {
  const { t } = useTranslation();

  const moderation = useModeration();
  const update = useUpdateModeration();

  const [word, setWord] = useState('');
  const [emoji, setEmoji] = useState('');

  if (moderation.isPending || !moderation.data) {
    return (
      <div className="page-shell max-w-[760px]">
        <FeedSkeleton count={3} />
      </div>
    );
  }

  const config = moderation.data;

  function addWord(): void {
    const next = word.trim();
    if (next.length === 0) return;
    // Case-insensitive duplicate check: adding "Rubbish" when "rubbish" is
    // already listed would create a second entry that does nothing.
    const exists = config.forbiddenWords.some(
      (w) => w.toLocaleLowerCase() === next.toLocaleLowerCase(),
    );
    if (exists) {
      setWord('');
      return;
    }
    update.mutate({ forbiddenWords: [...config.forbiddenWords, next] });
    setWord('');
    toast(t('moderation.wordAdded'), { tone: 'accent' });
  }

  function addEmoji(): void {
    const next = firstGrapheme(emoji.trim());
    if (next === undefined || config.forbiddenEmojis.includes(next)) {
      setEmoji('');
      return;
    }
    update.mutate({ forbiddenEmojis: [...config.forbiddenEmojis, next] });
    setEmoji('');
    toast(t('moderation.emojiAdded'), { tone: 'accent' });
  }

  return (
    <div className="page-shell screen-enter max-w-[760px]">
      <PageHeader title={t('moderation.title')} subtitle={t('moderation.subtitle')} />

      {/* ── Forbidden words ────────────────────────────────────────────── */}
      <section className="mt-6">
        <SectionHeading rank="label" className="mb-2">
          {t('moderation.words')}
        </SectionHeading>
        <p className="mb-3 max-w-[58ch] text-sm text-muted-2">{t('moderation.wordsHint')}</p>

        <div className="card px-4.5 py-4">
          <div className="flex flex-wrap items-end gap-2">
            <Field label={t('moderation.addWord')} className="min-w-[220px] flex-1">
              <TextInput
                value={word}
                placeholder={t('moderation.wordPlaceholder')}
                onChange={setWord}
              />
            </Field>
            <Button variant="primary" iconStart={<NavIcon name="plus" size={16} />} disabled={word.trim().length === 0} onClick={addWord}>
              {t('moderation.add')}
            </Button>
          </div>

          {config.forbiddenWords.length === 0 ? (
            <p className="mt-4 text-base text-muted-3">{t('moderation.noWords')}</p>
          ) : (
            <ul className="mt-4 flex flex-wrap gap-2">
              {config.forbiddenWords.map((entry) => (
                <li key={entry}>
                  <span className="inline-flex items-center gap-1.5 rounded-pill border border-line-input bg-surface px-3 py-1 text-base text-ink">
                    <span dir="auto">{entry}</span>
                    <button
                      type="button"
                      aria-label={t('moderation.removeWord', { word: entry })}
                      onClick={() => {
                        update.mutate({
                          forbiddenWords: config.forbiddenWords.filter((w) => w !== entry),
                        });
                        toast(t('moderation.wordRemoved'), { tone: 'neutral' });
                      }}
                      className="pressable grid size-5 place-items-center rounded-full text-muted-3 hover:text-danger"
                    >
                      <NavIcon name="close" size={13} />
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* ── Tone ───────────────────────────────────────────────────────── */}
      <section className="mt-8">
        <SectionHeading rank="label" className="mb-2">
          {t('moderation.tone')}
        </SectionHeading>
        <div className="card px-4.5 py-4">
          <Toggle
            checked={config.playfulPersian}
            onChange={(playfulPersian) => {
              update.mutate({ playfulPersian });
              toast(playfulPersian ? t('moderation.toneOn') : t('moderation.toneOff'), {
                tone: 'accent',
              });
            }}
            label={t('moderation.toneToggle')}
            hint={t('moderation.toneHint')}
          />
          {/*
            Said plainly, because it is the question somebody will ask before
            turning this on: the jokes never touch a rule, a warning or a
            privacy promise. Those keys are simply absent from the overlay.
          */}
          <p className="mt-3 border-t border-line-soft pt-3 text-sm text-muted-2">
            {t('moderation.toneScope')}
          </p>
        </div>
      </section>

      {/* ── Servatjoo mode ─────────────────────────────────────────────── */}
      <section className="mt-8">
        <SectionHeading rank="label" className="mb-2">
          {t('moderation.servatjoo')}
        </SectionHeading>

        <div className="card px-4.5 py-4">
          <Toggle
            checked={config.servatjooEnabled}
            onChange={(servatjooEnabled) => {
              update.mutate({ servatjooEnabled });
              toast(
                servatjooEnabled ? t('moderation.servatjooOn') : t('moderation.servatjooOff'),
                { tone: 'accent' },
              );
            }}
            label={t('moderation.servatjooToggle')}
            hint={t('moderation.servatjooHint')}
          />

          {/*
            The emoji list is only reachable once the mode is on. A blocklist for
            a feature nobody can use is a screen that raises a question — "what
            is this for?" — and answers it nowhere.
          */}
          {config.servatjooEnabled && (
            <div className="mt-5 border-t border-line-soft pt-4">
              <p className="label-caps mb-2">{t('moderation.emojis')}</p>
              <p className="mb-3 max-w-[58ch] text-sm text-muted-2">
                {t('moderation.emojisHint')}
              </p>

              <div className="flex flex-wrap items-end gap-2">
                <Field label={t('moderation.addEmoji')} className="w-40">
                  <TextInput value={emoji} placeholder="🍌" onChange={setEmoji} />
                </Field>
                <Button variant="primary" iconStart={<NavIcon name="plus" size={16} />} disabled={emoji.trim().length === 0} onClick={addEmoji}>
                  {t('moderation.add')}
                </Button>
              </div>

              {config.forbiddenEmojis.length === 0 ? (
                <p className="mt-4 text-base text-muted-3">{t('moderation.noEmojis')}</p>
              ) : (
                <ul className="mt-4 flex flex-wrap gap-2">
                  {config.forbiddenEmojis.map((entry) => (
                    <li key={entry}>
                      <button
                        type="button"
                        aria-label={t('moderation.removeEmoji', { emoji: entry })}
                        onClick={() => {
                          update.mutate({
                            forbiddenEmojis: config.forbiddenEmojis.filter((e) => e !== entry),
                          });
                          toast(t('moderation.emojiRemoved'), { tone: 'neutral' });
                        }}
                        className={cn(
                          'pressable rounded-pill border border-line-input bg-surface',
                          'px-3 py-1 text-lg hover:border-danger',
                        )}
                      >
                        {entry}
                        <span className="ms-1.5 inline-flex text-muted-3">
                          <NavIcon name="close" size={13} />
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
