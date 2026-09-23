import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { useLocale } from '@/stores/ui';
import { autoDir, formatNumber, numericFontClass } from '@/lib/format';
import { Avatar } from '@/components/Avatar';
import { Bidi } from '@/components/primitives/Bidi';
import { Button } from '@/components/primitives/Button';
import { PageHeader } from '@/components/primitives/PageHeader';
import { EmptyState } from '@/components/primitives/EmptyState';
import { FeedSkeleton } from '@/components/primitives/Skeleton';
import { nominationCandidates } from '@kudora/shared';

import { useMe, useOpenSurveys, usePeople, useSubmitSurvey } from '@/data/queries';
import type { SurveyAnswerInput, SurveyDto, SurveyQuestionDto, UserSummary } from '@/data/types';

/** 1–5, and the labels are frequencies rather than agreement — see below. */
const SCALE = [1, 2, 3, 4, 5] as const;

/**
 * The kinds this screen can draw, and therefore the kinds an administrator is
 * offered. The other three in the enum are not renderable here, and a question
 * nobody can answer is worse than a question nobody was asked.
 */
const ANSWERABLE = new Set(['SCALE', 'PEER_NOMINATION']);

/**
 * Pulse questions, answered pseudonymously.
 *
 * Two sentences on this screen are doing more work than the rest of it combined,
 * and neither is decoration:
 *
 *   "Your answer is stored pseudonymously. Nobody, including HR, can trace it
 *    back to you."
 *
 * — which is true because of how the API is built, not because we say so: the
 * identity is stored so one person cannot vote twice and so you can change your
 * mind, and no endpoint anywhere returns who said what.
 *
 *   "Results unlock once at least N people have replied."
 *
 * — which is the k-anonymity floor, shown BEFORE anybody answers. Withholding is
 * the default and revealing is what has to be earned, and a person deciding
 * whether to answer honestly deserves to know that up front rather than to
 * discover an empty results page later.
 */
export default function SurveysPage() {
  const { t } = useTranslation();
  const { data, isPending } = useOpenSurveys();

  const surveys = data ?? [];

  return (
    <div className="page-shell screen-enter max-w-[620px]">
      <PageHeader title={t('surveys.title')} subtitle={t('surveys.subtitle')} />

      <div className="mt-6 flex flex-col gap-4">
        {isPending ? (
          <FeedSkeleton count={1} />
        ) : surveys.length === 0 ? (
          <EmptyState icon="surveys" title={t('surveys.emptyTitle')} body={t('surveys.emptyBody')} />
        ) : (
          surveys.map((survey) => <SurveyCard key={survey.id} survey={survey} />)
        )}
      </div>
    </div>
  );
}

function SurveyCard({ survey }: { survey: SurveyDto }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const mono = numericFontClass(locale);
  const submit = useSubmitSurvey();

  /*
   * One entry per question, keyed by question id, because a survey is a list and
   * always was: the model stores many questions, the API refuses a response that
   * skips a required one, and this screen used to render `questions[0]` and
   * submit that alone. A two-question survey was therefore unanswerable — the
   * server rejected every attempt for the question the screen never showed.
   */
  const [scales, setScales] = useState<Record<string, number>>({});
  const [nominees, setNominees] = useState<Record<string, UserSummary>>({});

  const questions = survey.questions.filter((q) => ANSWERABLE.has(q.kind));
  const titleIsTheQuestion =
    questions.length === 1 && questions[0]?.kind === 'PEER_NOMINATION';
  const answered = survey.hasResponded;

  const unanswered = questions.filter(
    (q) => q.required && scales[q.id] === undefined && nominees[q.id] === undefined,
  );

  function send(): void {
    const answers = questions.flatMap<SurveyAnswerInput>((question) => {
      if (question.kind === 'SCALE') {
        const value = scales[question.id];
        return value === undefined ? [] : [{ questionId: question.id, valueInt: value }];
      }
      const person = nominees[question.id];
      return person === undefined ? [] : [{ questionId: question.id, subjectUserId: person.id }];
    });
    if (answers.length === 0) return;
    submit.mutate({ surveyId: survey.id, answers });
  }

  if (answered) {
    const replies = survey.responseCount;
    const threshold = survey.minResponsesToReveal;

    return (
      <section className="card rounded-panel px-7 py-7">
        <h2 className="text-xl font-[650] text-ink">{t('surveys.recorded')}</h2>
        <p className="mt-1.5 max-w-[54ch] text-md text-muted">{t('surveys.pseudonymous')}</p>

        <div className="mt-5 border-t border-line-soft pt-4">
          <div className="flex items-center justify-between gap-3">
            <span className="text-md font-semibold text-warn">{t('surveys.withheld')}</span>
            {/*
              The counter is shown only when the server told us how many people
              have replied. The open-surveys endpoint does not return that today,
              so rather than invent a number the card falls back to the sentence
              underneath — which carries the same promise without a fake bar.
            */}
            {replies !== null && (
              <span className={cn('text-md text-muted-2', mono)}>
                {formatNumber(replies, locale)} / {formatNumber(threshold, locale)}
              </span>
            )}
          </div>

          {replies !== null && (
            <div className="mt-2 h-2 overflow-hidden rounded-[6px] bg-line" aria-hidden="true">
              <div
                className="h-full rounded-[6px] bg-warn transition-[width] duration-progress"
                style={{ inlineSize: `${Math.min(100, (replies / threshold) * 100).toFixed(1)}%` }}
              />
            </div>
          )}

          <p className="mt-2.5 max-w-[58ch] text-sm text-muted-2">
            {t('surveys.threshold', { count: threshold })}
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className="card rounded-panel px-6 py-6">
      <h2 className="text-xl leading-[1.45] font-semibold text-ink">
        {survey.title[locale] || survey.title.en}
      </h2>
      {survey.description !== null && (
        <p className="mt-1.5 max-w-[58ch] text-md text-muted">
          {survey.description[locale] || survey.description.en}
        </p>
      )}

      <div className="mt-5 flex flex-col gap-6">
        {questions.map((question) => (
          <div key={question.id}>
            {/*
              A nomination survey's title IS its question, and its one question
              stores the title as wording. Printing it again under the title
              would ask the same thing twice.
            */}
            {!titleIsTheQuestion && (
              <p className="text-lg leading-[1.5] font-semibold text-ink">
                {question.prompt[locale] || question.prompt.en}
              </p>
            )}

            {question.kind === 'SCALE' ? (
              <div className="mt-3 flex flex-wrap gap-2">
                {SCALE.map((value) => (
                  <button
                    key={value}
                    type="button"
                    disabled={submit.isPending}
                    aria-pressed={scales[question.id] === value}
                    onClick={() => setScales((current) => ({ ...current, [question.id]: value }))}
                    className={cn(
                      'pressable rounded-bar border px-4 py-2 text-base font-medium',
                      scales[question.id] === value
                        ? 'border-accent-line bg-accent-soft text-accent-strong'
                        : 'border-line-input bg-surface text-ink hover:border-accent',
                    )}
                  >
                    {t(`surveys.scale.${value}`)}
                  </button>
                ))}
              </div>
            ) : (
              <NominationPicker
                question={question}
                picked={nominees[question.id] ?? null}
                disabled={submit.isPending}
                onPick={(person) =>
                  setNominees((current) => {
                    if (person === null) {
                      const { [question.id]: _dropped, ...rest } = current;
                      return rest;
                    }
                    return { ...current, [question.id]: person };
                  })
                }
              />
            )}
          </div>
        ))}
      </div>

      {/*
        An explicit send, for every kind rather than only for nominations.
        Tapping a scale point used to submit on the spot, which cannot work once
        a survey has a second question — and a screen where some answers commit
        instantly and others wait for a button is a screen nobody can predict.
      */}
      <div className="mt-6 flex items-center gap-3 border-t border-line-soft pt-5">
        <Button
          variant="primary"
          disabled={submit.isPending || unanswered.length > 0}
          onClick={send}
        >
          {t('surveys.send')}
        </Button>
        {unanswered.length > 0 && (
          <span className="text-sm text-muted-2">
            {t('surveys.unanswered', { count: unanswered.length })}
          </span>
        )}
      </div>

      <p className="mt-4 max-w-[58ch] text-sm text-muted-2">{t('surveys.pseudonymous')}</p>
    </section>
  );
}

/**
 * "Name a colleague" — the whole company, as one choice.
 *
 * The roster is the directory rather than a list frozen into the question, which
 * is what makes an "employee of the year" survey survive a joiner: the options
 * are resolved when somebody answers, not when an administrator wrote the
 * question weeks earlier.
 *
 * YOURSELF IS NOT IN IT. The API refuses a self-nomination, and offering a
 * button that is guaranteed to fail teaches people the form is broken rather
 * than that the rule exists.
 */
function NominationPicker({
  question,
  picked,
  disabled,
  onPick,
}: {
  question: SurveyQuestionDto;
  picked: UserSummary | null;
  disabled: boolean;
  onPick: (person: UserSummary | null) => void;
}) {
  const { t } = useTranslation();
  const me = useMe();
  const [query, setQuery] = useState('');

  const people = usePeople(query.trim(), '');
  const myId = me.data?.user.id;

  /*
   * The shortlist, when the administrator narrowed one — `null` is everyone.
   * Filtered here so the picker never offers somebody the server will refuse;
   * the API checks the same list with the same shared reader.
   */
  const shortlist = useMemo(() => {
    const ids = nominationCandidates(question.options);
    return ids === null ? null : new Set(ids);
  }, [question.options]);

  const roster = useMemo(
    () =>
      (people.data ?? []).filter(
        (person) => person.id !== myId && (shortlist === null || shortlist.has(person.id)),
      ),
    [people.data, myId, shortlist],
  );

  if (picked !== null) {
    return (
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <span
          className={cn(
            'inline-flex items-center gap-2 rounded-pill border border-accent-line',
            'bg-accent-soft py-1 pe-3.5 ps-1 text-base font-medium text-accent-strong',
          )}
        >
          <Avatar user={picked} size={26} decorative />
          <Bidi>{picked.displayName}</Bidi>
        </span>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onPick(null)}
          className="pressable text-base font-medium text-accent underline-offset-4 hover:underline"
        >
          {t('surveys.changeNominee')}
        </button>
      </div>
    );
  }

  return (
    <div className="mt-3">
      <input
        value={query}
        dir={autoDir(query)}
        disabled={disabled}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={t('surveys.searchColleague')}
        aria-label={question.prompt.en}
        className={cn(
          'w-full rounded-bar border border-line-input bg-surface px-3.5 py-2.5',
          'text-base text-ink outline-none focus:border-accent',
        )}
      />

      {/*
        Scrollable rather than truncated. In a company of 72 the honest answer to
        "who are my options" is "everybody", and a list cut to the first ten with
        no way to reach the eleventh person is a list that loses them the vote.
      */}
      <div className="mt-2.5 flex max-h-[15rem] flex-col gap-1 overflow-y-auto pe-1">
        {roster.map((person) => (
          <button
            key={person.id}
            type="button"
            disabled={disabled}
            onClick={() => {
              onPick(person);
              setQuery('');
            }}
            className={cn(
              'pressable flex items-center gap-2.5 rounded-bar border border-transparent',
              'px-2 py-1.5 text-start text-base text-ink hover:border-accent hover:bg-accent-soft',
            )}
          >
            <Avatar user={person} size={26} decorative />
            <span className="min-w-0 flex-1 truncate">
              <Bidi>{person.displayName}</Bidi>
            </span>
            {person.title !== null && (
              <span className="hidden shrink-0 text-sm text-muted-3 sm:block">
                <Bidi>{person.title}</Bidi>
              </span>
            )}
          </button>
        ))}

        {!people.isPending && roster.length === 0 && (
          <p className="px-2 py-1.5 text-md text-muted-3">{t('surveys.noColleagues')}</p>
        )}
      </div>
    </div>
  );
}
