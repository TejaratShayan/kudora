import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { useLocale } from '@/stores/ui';
import { formatNumber, numericFontClass } from '@/lib/format';
import { PageHeader } from '@/components/primitives/PageHeader';
import { EmptyState } from '@/components/primitives/EmptyState';
import { FeedSkeleton } from '@/components/primitives/Skeleton';
import { useOpenSurveys, useSubmitSurvey } from '@/data/queries';
import type { SurveyDto } from '@/data/types';

/** 1–5, and the labels are frequencies rather than agreement — see below. */
const SCALE = [1, 2, 3, 4, 5] as const;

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

  const [picked, setPicked] = useState<number | null>(null);

  const question = survey.questions[0];
  const answered = survey.hasResponded;

  function choose(value: number): void {
    if (!question) return;
    setPicked(value);
    submit.mutate({ surveyId: survey.id, answers: [{ questionId: question.id, scale: value }] });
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
        {question ? question.prompt[locale] || question.prompt.en : survey.title[locale]}
      </h2>

      <div className="mt-5 flex flex-wrap gap-2">
        {SCALE.map((value) => (
          <button
            key={value}
            type="button"
            disabled={submit.isPending}
            aria-pressed={picked === value}
            onClick={() => choose(value)}
            className={cn(
              'pressable rounded-bar border px-4 py-2 text-base font-medium',
              picked === value
                ? 'border-accent-line bg-accent-soft text-accent-strong'
                : 'border-line-input bg-surface text-ink hover:border-accent',
            )}
          >
            {t(`surveys.scale.${value}`)}
          </button>
        ))}
      </div>

      <p className="mt-4 max-w-[58ch] text-sm text-muted-2">{t('surveys.pseudonymous')}</p>
    </section>
  );
}
