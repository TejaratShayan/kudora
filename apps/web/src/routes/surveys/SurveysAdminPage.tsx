import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { MIN_NOMINATION_CANDIDATES, nominationCandidates } from '@kudora/shared';

import { cn } from '@/lib/cn';
import { DateField } from '@/components/primitives/DateField';
import { useLocale } from '@/stores/ui';
import { formatDate, formatNumber, numericFontClass } from '@/lib/format';
import { Avatar } from '@/components/Avatar';
import { Bidi } from '@/components/primitives/Bidi';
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
  NumberInput,
  Pill,
  Select,
  TextInput,
} from '@/components/primitives/form';
import {
  useAdminSurveys,
  useCreateSurvey,
  usePeople,
  useUpdateSurvey,
  useScoreSurvey,
  useSetSurveyStatus,
  useSurveyResults,
} from '@/data/queries';
import type { AdminSurveyDto, SurveyCadence, SurveyStatus } from '@/data/types';

/**
 * Two kinds of survey, chosen once for the whole survey.
 *
 *   NOMINATION  "Employee of the year". The survey IS the question: its title
 *               asks it and the answer is a colleague's name, so there is no
 *               question box to fill in — a title, a description and who can
 *               be named are the whole survey. Stored as a single
 *               PEER_NOMINATION question whose wording is the title.
 *   SCALE       A pulse: one or more questions, each answered on the 1–5
 *               frequency scale. Here the questions are the content, so the
 *               boxes are back.
 *
 * The choice used to be made per QUESTION, which let one survey mix the two
 * and made a nomination survey look like it needed a question written for it.
 * It is per survey now, and fixed once anybody has answered.
 */
type SurveyType = 'NOMINATION' | 'SCALE';

type QuestionKind = 'SCALE' | 'PEER_NOMINATION';

interface QuestionDraft {
  /** Set when editing an existing question — how its answers stay attached. */
  id?: string;
  prompt: { en: string; fa: string };
  kind: QuestionKind;
  /**
   * PEER_NOMINATION only. `null` is EVERYONE — the default, every box ticked —
   * and is saved as `null` so it is resolved when somebody answers and a joiner
   * is still a candidate. A list appears only once somebody is unticked, and
   * then means exactly those people. See `nominationCandidates`.
   */
  candidates: string[] | null;
}

interface Draft {
  type: SurveyType;
  /**
   * NOMINATION only — who can be named. `null` is everyone (the default, every
   * box ticked). See `nominationCandidates`.
   */
  candidates: string[] | null;
  /** Set when editing; absent for a new survey. */
  editing?: {
    id: string;
    /** People have answered: only the words and the closing date may change. */
    locked: boolean;
    responses: number;
    /*
     * The stored instants, sent back untouched unless the day was changed. The
     * form edits calendar days, and re-deriving an instant from a day would turn
     * "unchanged" into "moved by a few hours" — which the server refuses on an
     * answered survey, correctly.
     */
    opensAt: string;
    closesAt: string;
  };
  slug: string;
  title: { en: string; fa: string };
  description: { en: string; fa: string };
  cadence: SurveyCadence;
  opensAt: string;
  closesAt: string;
  minResponsesToReveal: number;
  questions: QuestionDraft[];
}

const CADENCES: SurveyCadence[] = ['ONE_OFF', 'MONTHLY', 'QUARTERLY', 'ANNUAL'];

const STATUS_TONE: Record<SurveyStatus, 'neutral' | 'accent' | 'warn'> = {
  DRAFT: 'neutral',
  OPEN: 'accent',
  CLOSED: 'warn',
  SCORED: 'warn',
};

function emptyQuestion(): QuestionDraft {
  return { prompt: { en: '', fa: '' }, kind: 'SCALE', candidates: null };
}

/**
 * Which kind a stored survey is. Exactly one nomination question is a
 * NOMINATION survey; anything else is shown as questions — which is also how a
 * survey written while the kind was chosen per question (a mix, or several
 * nominations) stays editable without being reshaped into something it is not.
 */
function surveyTypeOf(survey: AdminSurveyDto): SurveyType {
  return survey.questions.length === 1 && survey.questions[0]?.kind === 'PEER_NOMINATION'
    ? 'NOMINATION'
    : 'SCALE';
}

/** An existing survey as the editor holds it. */
function draftFrom(survey: AdminSurveyDto): Draft {
  const type = surveyTypeOf(survey);
  return {
    type,
    candidates: type === 'NOMINATION' ? nominationCandidates(survey.questions[0]?.options) : null,
    editing: {
      id: survey.id,
      locked: survey.responseCount > 0,
      responses: survey.responseCount,
      opensAt: survey.opensAt,
      closesAt: survey.closesAt,
    },
    slug: survey.slug,
    title: survey.title,
    description: survey.description,
    cadence: survey.cadence,
    opensAt: survey.opensAt.slice(0, 10),
    closesAt: survey.closesAt.slice(0, 10),
    minResponsesToReveal: survey.minResponsesToReveal,
    questions: survey.questions.map((question) => ({
      id: question.id,
      prompt: question.prompt,
      kind: question.kind === 'SCALE' ? 'SCALE' : 'PEER_NOMINATION',
      candidates: nominationCandidates(question.options),
    })),
  };
}

/** What a question is sent as. */
function questionOptions(q: QuestionDraft): Record<string, unknown> | null {
  if (q.kind === 'SCALE') return { min: 1, max: 5 };
  // Null for everyone, resolved when somebody answers; a list once narrowed.
  return q.candidates === null ? null : { candidates: q.candidates };
}

function isoDay(offsetDays: number): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return d.toISOString().slice(0, 10);
}

/**
 * Surveys, from the seat that writes them.
 *
 * Two decisions on this screen are irreversible in practice and are treated as
 * such: the WORDING of a question, which cannot be un-asked once people have
 * answered it, and the REVEAL FLOOR, which is snapshotted at creation so that
 * lowering the company default later cannot retroactively expose a survey that
 * was promised more privacy than that.
 *
 * Everything is therefore created as a DRAFT and opened deliberately, and the
 * floor is set here rather than inherited silently.
 */
export default function SurveysAdminPage() {
  const { t } = useTranslation();
  const locale = useLocale();

  const surveys = useAdminSurveys();
  const create = useCreateSurvey();
  const update = useUpdateSurvey();
  const setStatus = useSetSurveyStatus();
  const score = useScoreSurvey();

  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resultsFor, setResultsFor] = useState<string | null>(null);

  const rows = surveys.data ?? [];

  function openNew(): void {
    setDraft({
      type: 'NOMINATION',
      candidates: null,
      slug: '',
      title: { en: '', fa: '' },
      description: { en: '', fa: '' },
      cadence: 'ONE_OFF',
      opensAt: isoDay(0),
      closesAt: isoDay(14),
      minResponsesToReveal: 12,
      questions: [emptyQuestion()],
    });
    setError(null);
  }

  async function save(): Promise<void> {
    if (!draft) return;
    setError(null);
    const editing = draft.editing;
    const input = {
      slug: draft.slug.trim(),
      title: draft.title,
      description: draft.description,
      cadence: draft.cadence,
      // Unchanged day → the stored instant, exactly. See Draft.editing.
      opensAt:
        draft.opensAt === editing?.opensAt.slice(0, 10)
          ? editing.opensAt
          : new Date(`${draft.opensAt}T00:00:00Z`).toISOString(),
      closesAt:
        draft.closesAt === editing?.closesAt.slice(0, 10)
          ? editing.closesAt
          : new Date(`${draft.closesAt}T23:59:59Z`).toISOString(),
      minResponsesToReveal: draft.minResponsesToReveal,
      questions:
        draft.type === 'NOMINATION'
          ? [
              {
                // Kept when editing, so the votes already cast stay attached.
                ...(draft.questions[0]?.kind === 'PEER_NOMINATION' && draft.questions[0].id
                  ? { id: draft.questions[0].id }
                  : {}),
                kind: 'PEER_NOMINATION' as const,
                // The survey's title IS its question. Stored as the wording so
                // the results screen and the answer screen have one to show.
                prompt: draft.title,
                options: draft.candidates === null ? null : { candidates: draft.candidates },
                required: true,
                sortOrder: 0,
              },
            ]
          : draft.questions.map((q, i) => ({
              ...(q.id === undefined ? {} : { id: q.id }),
              kind: q.kind,
              prompt: q.prompt,
              options: questionOptions(q),
              required: true,
              sortOrder: i,
            })),
    };
    try {
      if (editing) {
        await update.mutateAsync({ id: editing.id, input });
        toast(t('surveysAdmin.saved'), { tone: 'accent' });
      } else {
        await create.mutateAsync(input);
        toast(t('surveysAdmin.created'), { tone: 'accent' });
      }
      setDraft(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('errors.loadFailed'));
    }
  }

  const locked = draft?.editing?.locked ?? false;

  const valid =
    draft !== null &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(draft.slug.trim()) &&
    draft.title.en.trim().length > 0 &&
    draft.title.fa.trim().length > 0 &&
    (draft.type === 'NOMINATION'
      ? // One candidate is an announcement with a form attached, not a vote.
        draft.candidates === null || draft.candidates.length >= MIN_NOMINATION_CANDIDATES
      : draft.questions.length > 0 &&
        draft.questions.every(
          (q) =>
            q.prompt.en.trim().length > 0 &&
            q.prompt.fa.trim().length > 0 &&
            (q.kind !== 'PEER_NOMINATION' ||
              q.candidates === null ||
              q.candidates.length >= MIN_NOMINATION_CANDIDATES),
        )) &&
    draft.closesAt > draft.opensAt &&
    draft.minResponsesToReveal >= 2;

  return (
    <div className="page-shell screen-enter max-w-[820px]">
      <PageHeader
        title={t('surveysAdmin.title')}
        subtitle={t('surveysAdmin.subtitle')}
        action={
          <Button variant="primary" iconStart={<NavIcon name="plus" size={16} />} onClick={openNew}>
            {t('surveysAdmin.new')}
          </Button>
        }
      />

      <div className="mt-6">
        {surveys.isPending ? (
          <FeedSkeleton count={2} />
        ) : (
          <ul className="flex flex-col gap-2.5">
            {rows.map((survey) => (
              <SurveyRow
                key={survey.id}
                survey={survey}
                busy={setStatus.isPending || score.isPending}
                showingResults={resultsFor === survey.id}
                onToggleResults={() =>
                  setResultsFor((current) => (current === survey.id ? null : survey.id))
                }
                onStatus={(status) => {
                  setStatus.mutate({ id: survey.id, status });
                  toast(t(`surveysAdmin.moved.${status}`), { tone: 'accent' });
                }}
                onScore={() => {
                  score.mutate(survey.id);
                  toast(t('surveysAdmin.moved.SCORED'), { tone: 'accent' });
                }}
                onEdit={() => {
                  setDraft(draftFrom(survey));
                  setError(null);
                }}
              />
            ))}
          </ul>
        )}
      </div>

      {resultsFor && <Results surveyId={resultsFor} />}

      <EditorSheet
        open={draft !== null}
        title={draft?.editing ? t('surveysAdmin.editTitle') : t('surveysAdmin.newTitle')}
        subtitle={draft?.editing ? t('surveysAdmin.editSubtitle') : t('surveysAdmin.editorSubtitle')}
        onClose={() => setDraft(null)}
        onSave={() => void save()}
        saving={create.isPending || update.isPending}
        saveLabel={draft?.editing ? t('common.save') : t('surveysAdmin.saveDraft')}
        error={error}
      >
        {draft && (
          <>
            {locked && (
              <p className="rounded-card border border-warn-line bg-warn-soft px-4 py-3 text-sm text-warn">
                {t('surveysAdmin.lockedNote', { count: draft.editing?.responses ?? 0 })}
              </p>
            )}

            {/*
              The same segmented control the wall and the leaderboard use. Fixed
              once anybody has answered: turning a nomination into a scale would
              leave votes that no question can hold.
            */}
            <Field label={t('surveysAdmin.field.type')}>
              <div className="seg-track self-start" role="radiogroup" aria-label={t('surveysAdmin.field.type')}>
                {(['NOMINATION', 'SCALE'] as const).map((type) => (
                  <button
                    key={type}
                    type="button"
                    role="radio"
                    aria-checked={draft.type === type}
                    aria-pressed={draft.type === type}
                    disabled={locked && draft.type !== type}
                    onClick={() =>
                      setDraft({
                        ...draft,
                        type,
                        // A scale survey needs a question to start from.
                        questions:
                          type === 'SCALE' && !draft.questions.some((q) => q.kind === 'SCALE')
                            ? [emptyQuestion()]
                            : draft.questions,
                      })
                    }
                    className="seg-item pressable disabled:opacity-40"
                  >
                    {t(`surveysAdmin.type.${type}`)}
                  </button>
                ))}
              </div>
            </Field>

            <Field label={t('catalogue.field.slug')} hint={t('labels.slugHint')}>
              <TextInput
                value={draft.slug}
                mono
                dir="ltr"
                disabled={locked}
                placeholder="recognition-specificity"
                onChange={(slug) => setDraft({ ...draft, slug })}
              />
            </Field>

            <Field label={t('surveysAdmin.field.title')}>
              <I18nInput value={draft.title} onChange={(title) => setDraft({ ...draft, title })} />
            </Field>

            <Field label={t('surveysAdmin.field.description')}>
              <I18nInput
                multiline
                value={draft.description}
                onChange={(description) => setDraft({ ...draft, description })}
              />
            </Field>

            {/*
              `md`, not `sm`. A DateField is three controls — day, month, year —
              and needs roughly 260px before they stop colliding. At the `sm`
              breakpoint inside this sheet each column is far narrower than that,
              so the two dates overlapped and the sheet grew a horizontal
              scrollbar. Stacking until there is genuinely room is the fix; the
              field itself also wraps now rather than overflowing.
            */}
            <div className="grid gap-4 md:grid-cols-2">
              <Field label={t('surveysAdmin.field.opens')}>
                <DateField
                  value={draft.opensAt}
                  disabled={locked}
                  onChange={(opensAt) => setDraft({ ...draft, opensAt })}
                />
              </Field>
              <Field label={t('surveysAdmin.field.closes')}>
                <DateField
                  value={draft.closesAt}
                  onChange={(closesAt) => setDraft({ ...draft, closesAt })}
                />
              </Field>
            </div>

            <Field label={t('surveysAdmin.field.cadence')}>
              <Select
                value={draft.cadence}
                onChange={(cadence) => setDraft({ ...draft, cadence })}
                options={CADENCES.map((value) => ({
                  value,
                  label: t(`surveysAdmin.cadence.${value}`),
                }))}
              />
            </Field>

            <Field label={t('surveysAdmin.field.floor')} hint={t('surveysAdmin.floorHint')}>
              {locked ? (
                /* Lowering it now would expose answers given under a higher one. */
                <p className="py-2 text-lg text-ink">
                  {t('surveysAdmin.replies', { count: draft.minResponsesToReveal })}
                </p>
              ) : (
                <NumberInput
                  value={draft.minResponsesToReveal}
                  min={2}
                  max={1000}
                  onChange={(minResponsesToReveal) =>
                    setDraft({ ...draft, minResponsesToReveal: minResponsesToReveal ?? 2 })
                  }
                  // `replies` is a PLURAL key (`replies_one` / `replies_other`).
                  // Asked for without a count, i18next has no form to choose and
                  // returns the key itself — which is why the field read
                  // "surveysAdmin.replies" on screen.
                  suffix={t('surveysAdmin.replies', { count: draft.minResponsesToReveal })}
                />
              )}
            </Field>

            {draft.type === 'NOMINATION' ? (
              /*
                No question box: the title asks it. Only who can be named is
                left to decide, and by default it is everybody.
              */
              <div>
                <p className="max-w-[58ch] text-sm text-muted-2">{t('surveysAdmin.nominationHint')}</p>
                <CandidatePicker
                  disabled={locked}
                  value={draft.candidates}
                  onChange={(candidates) => setDraft({ ...draft, candidates })}
                />
              </div>
            ) : (
              <div>
                <p className="label-section mb-2">{t('surveysAdmin.questions')}</p>
                <p className="mb-3 max-w-[54ch] text-sm text-muted-2">
                  {t('surveysAdmin.questionsHint')}
                </p>

                <div className="flex flex-col gap-4">
                  {draft.questions.map((question, index) => (
                    <div key={index} className="rounded-card border border-line bg-surface p-4">
                      <div className="mb-2 flex items-center justify-between gap-3">
                        <span className="label-caps">
                          {t('surveysAdmin.question', { n: formatNumber(index + 1, locale) })}
                        </span>
                        {!locked && draft.questions.length > 1 && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              setDraft({
                                ...draft,
                                questions: draft.questions.filter((_, i) => i !== index),
                              })
                            }
                          >
                            {t('surveysAdmin.removeQuestion')}
                          </Button>
                        )}
                      </div>
                      <I18nInput
                        multiline
                        value={question.prompt}
                        onChange={(prompt) =>
                          setDraft({
                            ...draft,
                            questions: draft.questions.map((q, i) =>
                              i === index ? { ...q, prompt } : q,
                            ),
                          })
                        }
                      />

                      {question.kind === 'PEER_NOMINATION' && (
                        <CandidatePicker
                          disabled={locked}
                          value={question.candidates}
                          onChange={(candidates) =>
                            setDraft({
                              ...draft,
                              questions: draft.questions.map((q, i) =>
                                i === index ? { ...q, candidates } : q,
                              ),
                            })
                          }
                        />
                      )}
                    </div>
                  ))}
                </div>

                {!locked && (
                  <Button
                    className="mt-3"
                    size="sm"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        questions: [...draft.questions, emptyQuestion()],
                      })
                    }
                  >
                    {t('surveysAdmin.addQuestion')}
                  </Button>
                )}
              </div>
            )}

            {!valid && <p className="text-sm text-muted-2">{t('labels.incomplete')}</p>}
          </>
        )}
      </EditorSheet>
    </div>
  );
}

function SurveyRow({
  survey,
  busy,
  showingResults,
  onToggleResults,
  onStatus,
  onScore,
  onEdit,
}: {
  survey: AdminSurveyDto;
  busy: boolean;
  showingResults: boolean;
  onToggleResults: () => void;
  onStatus: (status: SurveyStatus) => void;
  onScore: () => void;
  onEdit: () => void;
}) {
  const { t } = useTranslation();
  const locale = useLocale();

  return (
    <ConfigRow
      title={survey.title[locale] || survey.title.en}
      badges={<Pill tone={STATUS_TONE[survey.status]}>{t(`surveysAdmin.status.${survey.status}`)}</Pill>}
      meta={
        <span className={numericFontClass(locale)}>
          {t('surveysAdmin.replyCount', {
            count: survey.responseCount,
            floor: formatNumber(survey.minResponsesToReveal, locale),
          })}
          <span aria-hidden="true"> · </span>
          {t('surveysAdmin.closesOn', { date: formatDate(survey.closesAt, locale) })}
        </span>
      }
      actions={
        <>
          {/* A scored survey is final: its results and badges came from it. */}
          {survey.status !== 'SCORED' && (
            <Button size="sm" variant="ghost" onClick={onEdit}>
              {t('surveysAdmin.edit')}
            </Button>
          )}
          {survey.status === 'DRAFT' && (
            <Button size="sm" variant="primary" disabled={busy} onClick={() => onStatus('OPEN')}>
              {t('surveysAdmin.open')}
            </Button>
          )}
          {survey.status === 'OPEN' && (
            <Button size="sm" variant="danger" disabled={busy} onClick={() => onStatus('CLOSED')}>
              {t('surveysAdmin.close')}
            </Button>
          )}
          {survey.status === 'CLOSED' && (
            /*
              Scoring is its own verb, not a status change: it materialises the
              aggregates and awards the survey badges, and it is irreversible —
              which is why it only appears once the survey can no longer collect
              a reply that would change the numbers.
            */
            <Button size="sm" variant="primary" disabled={busy} onClick={onScore}>
              {t('surveysAdmin.score')}
            </Button>
          )}
          <Button size="sm" onClick={onToggleResults} aria-expanded={showingResults}>
            {t('surveysAdmin.results')}
          </Button>
        </>
      }
    />
  );
}

/**
 * Results, or a stated refusal.
 *
 * The withheld branch is the one that matters. It reports how many more replies
 * are needed rather than showing an empty chart, because an admin looking at
 * blank bars assumes the feature is broken and asks somebody to "just check the
 * database" — which is exactly the thing the floor exists to prevent.
 */
function Results({ surveyId }: { surveyId: string }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const mono = numericFontClass(locale);
  const { data, isPending } = useSurveyResults(surveyId);

  if (isPending || !data) {
    return (
      <div className="mt-4">
        <FeedSkeleton count={1} />
      </div>
    );
  }

  if (!data.revealed) {
    return (
      <div className="mt-4 rounded-card border border-warn-line bg-warn-soft px-5 py-4">
        <p className="text-md font-semibold text-warn">{t('surveys.withheld')}</p>
        <p className="mt-1 max-w-[58ch] text-base text-warn">
          {t('surveysAdmin.needMore', {
            count: data.required - data.responses,
            required: formatNumber(data.required, locale),
          })}
        </p>
      </div>
    );
  }

  return (
    <div className="mt-4 card px-5 py-4">
      <p className="label-section mb-3">{t('surveysAdmin.results')}</p>
      <div className="flex flex-col gap-5">
        {data.questions.map((question) => {
          /*
           * The leader's count, not the sum, is what a nomination bar is drawn
           * against: votes are spread across the whole company, so scaling to
           * the total would render the winner of a 72-person field as a stub
           * and the chart would say nothing at all.
           */
          const scaleTotal = question.distribution.reduce((sum, d) => sum + d.count, 0) || 1;
          const topVote = question.nominations[0]?.count ?? 1;

          return (
            <div key={question.questionId}>
              <p className="text-md text-ink">{question.prompt[locale] || question.prompt.en}</p>
              {question.meanBps !== null && (
                <p className={cn('mt-0.5 text-sm text-muted-2', mono)}>
                  {t('surveysAdmin.mean', {
                    value: formatNumber(question.meanBps / 100, locale),
                  })}
                </p>
              )}
              <div className="mt-2 flex flex-col gap-1.5">
                {question.distribution.map((bucket) => (
                  <div key={bucket.value} className="flex items-center gap-2">
                    <span className={cn('w-16 shrink-0 text-xs text-muted-2', mono)}>
                      {t(`surveys.scale.${bucket.value}`)}
                    </span>
                    <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-[6px] bg-line">
                      <span
                        className="block h-full rounded-[6px] bg-accent"
                        style={{ inlineSize: `${Math.round((bucket.count / scaleTotal) * 100)}%` }}
                      />
                    </span>
                    <span className={cn('w-8 shrink-0 text-end text-xs text-muted-2', mono)}>
                      {formatNumber(bucket.count, locale)}
                    </span>
                  </div>
                ))}

                {question.nominations.map((row) => (
                  <div key={row.userId} className="flex items-center gap-2">
                    <span className="flex w-44 shrink-0 items-center gap-2 text-xs text-ink">
                      {/*
                        A nominee who has left keeps their votes and loses their
                        name: the aggregate is a historical fact, and dropping
                        the row would silently change a total somebody counted.
                      */}
                      {row.user === null ? (
                        <span className="truncate text-muted-3">
                          {t('surveysAdmin.formerColleague')}
                        </span>
                      ) : (
                        <>
                          <Avatar user={row.user} size={22} decorative />
                          <span className="truncate">
                            <Bidi>{row.user.displayName}</Bidi>
                          </span>
                        </>
                      )}
                    </span>
                    <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-[6px] bg-line">
                      <span
                        className="block h-full rounded-[6px] bg-accent"
                        style={{ inlineSize: `${Math.round((row.count / topVote) * 100)}%` }}
                      />
                    </span>
                    <span className={cn('w-8 shrink-0 text-end text-xs text-muted-2', mono)}>
                      {formatNumber(row.count, locale)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * The shortlist for a nomination: every employee, ALL TICKED by default.
 *
 * Defaulting to everyone is the point — "best employee of the company" is a
 * question about the company, and an administrator should have to act to
 * narrow it rather than act to make it complete. Unticking is how managers,
 * last year's winner, or everyone outside one department are left out.
 *
 * The state is `null` for as long as nothing has been unticked, and becomes an
 * explicit list the moment something is. Ticking the last box back turns it
 * into `null` again, so "I unticked one person and changed my mind" saves the
 * same survey as never having touched it.
 */
export function CandidatePicker({
  value,
  onChange,
  disabled = false,
}: {
  value: string[] | null;
  onChange: (next: string[] | null) => void;
  /** Read-only once people have answered: narrowing it would void their votes. */
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const locale = useLocale();
  const mono = numericFontClass(locale);
  const [query, setQuery] = useState('');

  // The whole directory: `/users` with no query is everybody who can be named.
  const people = usePeople('', '');
  const everyone = people.data ?? [];
  const allIds = everyone.map((person) => person.id);

  const selected = new Set(value ?? allIds);
  const allTicked = value === null || allIds.every((id) => selected.has(id));

  function commit(next: Set<string>): void {
    // Everybody ticked is `null`, not a list of everybody — see above.
    onChange(allIds.every((id) => next.has(id)) ? null : allIds.filter((id) => next.has(id)));
  }

  function toggle(id: string): void {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    commit(next);
  }

  const term = query.trim().toLowerCase();
  const shown =
    term === ''
      ? everyone
      : everyone.filter((person) =>
          [person.displayName, person.samAccountName, person.title ?? '']
            .join(' ')
            .toLowerCase()
            .includes(term),
        );

  const count = allTicked ? everyone.length : selected.size;
  const tooFew = !allTicked && count < MIN_NOMINATION_CANDIDATES;

  return (
    <div className="mt-4 rounded-card border border-line-soft bg-surface-alt/40 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="label-section">{t('surveysAdmin.candidates')}</span>
        <span className={cn('text-sm', tooFew ? 'font-semibold text-danger' : 'text-muted-2', mono)}>
          {t('surveysAdmin.candidatesCount', {
            selected: formatNumber(count, locale),
            total: formatNumber(everyone.length, locale),
          })}
        </span>
      </div>
      <p className="mt-1 max-w-[58ch] text-sm text-muted-2">
        {allTicked ? t('surveysAdmin.candidatesAll') : t('surveysAdmin.candidatesSome')}
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <label className="inline-flex items-center gap-2 text-base font-semibold text-ink">
          <input
            type="checkbox"
            checked={allTicked}
            // Partly ticked reads as partly ticked, not as "off".
            ref={(node) => {
              if (node) node.indeterminate = !allTicked && selected.size > 0;
            }}
            disabled={disabled}
            onChange={() => onChange(allTicked ? [] : null)}
            className="size-4 accent-[var(--color-accent-strong)]"
          />
          {t('surveysAdmin.selectAll')}
        </label>
        <div className="min-w-[12rem] flex-1">
          <TextInput value={query} onChange={setQuery} placeholder={t('surveysAdmin.searchPeople')} />
        </div>
      </div>

      <ul className="mt-2.5 max-h-[16rem] overflow-y-auto pe-1">
        {shown.map((person) => (
          <li key={person.id}>
            <label className="flex cursor-pointer items-center gap-2.5 rounded-bar px-2 py-1.5 hover:bg-surface">
              <input
                type="checkbox"
                checked={selected.has(person.id)}
                disabled={disabled}
                onChange={() => toggle(person.id)}
                className="size-4 shrink-0 accent-[var(--color-accent-strong)]"
              />
              <Avatar user={person} size={22} decorative />
              <span className="min-w-0 flex-1 truncate text-base text-ink">
                <Bidi>{person.displayName}</Bidi>
              </span>
              {person.title !== null && (
                <span className="hidden shrink-0 text-sm text-muted-3 sm:block">
                  <Bidi>{person.title}</Bidi>
                </span>
              )}
            </label>
          </li>
        ))}
        {!people.isPending && shown.length === 0 && (
          <li className="px-2 py-1.5 text-md text-muted-3">{t('surveys.noColleagues')}</li>
        )}
      </ul>

      {tooFew && (
        <p className="mt-2 text-sm font-semibold text-danger">
          {t('surveysAdmin.tooFewCandidates', { count: MIN_NOMINATION_CANDIDATES })}
        </p>
      )}
    </div>
  );
}
