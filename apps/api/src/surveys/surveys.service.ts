/**
 * Surveys (feature 9).
 *
 * READ ADR-0005 BEFORE CHANGING ANYTHING HERE. The privacy model is not a layer on
 * top of this service; it is the reason the service is shaped the way it is.
 *
 * The rule that constrains every method below: **`responderId` is written, and never
 * read back out alongside an answer.** It exists so one person cannot vote twice, so
 * participation can be rewarded, and so somebody can change their mind. It does not
 * exist so an admin can find out who said what, and there is deliberately no method
 * here that would let them — `test/surveys/pseudonymity.test.ts` reads this file and
 * fails if one appears.
 */
import { Injectable, Logger } from '@nestjs/common';

import {
  canReveal,
  meanScore,
  MIN_NOMINATION_CANDIDATES,
  nominationCandidates,
  tally,
  topRated,
  SURVEY_DEFAULTS,
} from '@kudora/shared';

import { Prisma } from '../generated/prisma/client.js';
import { AUDIT_ACTIONS, AuditService } from '../audit/audit.service.js';
import { AppException } from '../common/errors.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SettingsService } from '../settings/settings.service.js';
import type { RequestFingerprint } from '../audit/audit.service.js';
import type { SurveyStatus } from '../generated/prisma/enums.js';

export interface SubmittedAnswer {
  questionId: string;
  valueInt?: number | null;
  valueText?: string | null;
  subjectUserId?: string | null;
}

@Injectable()
export class SurveysService {
  private readonly logger = new Logger(SurveysService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  // ── what a person can see and answer ──────────────────────────────────────

  /**
   * Surveys this person may answer right now, and whether they already have.
   *
   * `hasResponded` is computed with a `count`, never by returning the response — the
   * distinction matters because a method that returns somebody's response object is
   * one refactor away from returning somebody ELSE'S.
   */
  async openFor(userId: string) {
    const now = new Date();
    const surveys = await this.prisma.db.survey.findMany({
      where: { status: 'OPEN', opensAt: { lte: now }, closesAt: { gt: now } },
      orderBy: { closesAt: 'asc' },
      include: {
        questions: { orderBy: { sortOrder: 'asc' } },
        /**
         * A COUNT, which is deliberately the one fact about participation an
         * employee may see: the answered screen draws "9 of 12 needed" from it,
         * and the number is already public in spirit — it is the same threshold
         * sentence everyone reads before answering.
         */
        _count: { select: { responses: true } },
      },
    });

    const answered = await this.prisma.db.surveyResponse.findMany({
      where: { responderId: userId, surveyId: { in: surveys.map((s) => s.id) } },
      select: { surveyId: true },
    });
    const answeredIds = new Set(answered.map((a) => a.surveyId));

    return surveys.map(({ _count, ...survey }) => ({
      ...survey,
      hasResponded: answeredIds.has(survey.id),
      responseCount: _count.responses,
    }));
  }

  /**
   * Records one person's answers.
   *
   * The `@@unique([surveyId, responderId])` constraint is the guard against a double
   * vote — checked by the database, not by reading first and deciding. A resubmission
   * REPLACES the previous answers rather than being refused: somebody who changes
   * their mind about a workplace survey should be able to say so, and the alternative
   * is people not answering honestly the first time.
   */
  async respond(
    userId: string,
    surveyId: string,
    answers: readonly SubmittedAnswer[],
  ): Promise<{ questionsAnswered: number; replaced: boolean }> {
    const now = new Date();

    const survey = await this.prisma.db.survey.findUnique({
      where: { id: surveyId },
      include: { questions: true },
    });
    if (survey === null) throw new AppException('NOT_FOUND', 'No such survey');
    if (survey.status !== 'OPEN' || survey.opensAt > now || survey.closesAt <= now) {
      throw new AppException('FEATURE_DISABLED', 'That survey is not open');
    }

    const questionById = new Map(survey.questions.map((q) => [q.id, q]));
    const nominated = new Set<string>();
    for (const answer of answers) {
      const question = questionById.get(answer.questionId);
      if (question === undefined) {
        throw new AppException('VALIDATION_FAILED', 'That question is not part of this survey');
      }
      if (question.kind === 'SCALE') {
        const options = (question.options ?? {}) as { min?: number; max?: number };
        const min = options.min ?? SURVEY_DEFAULTS.scaleMin;
        const max = options.max ?? SURVEY_DEFAULTS.scaleMax;
        if (
          typeof answer.valueInt !== 'number' ||
          !Number.isInteger(answer.valueInt) ||
          answer.valueInt < min ||
          answer.valueInt > max
        ) {
          throw new AppException('VALIDATION_FAILED', `That answer must be between ${min} and ${max}`);
        }
      }
      if (question.kind === 'PEER_NOMINATION') {
        const subject = answer.subjectUserId ?? null;
        if (subject === null) {
          /*
           * An optional nomination may be skipped; a required one may not.
           * Without this, a required "best employee" question was satisfiable by
           * an answer row naming nobody — the required-question check below only
           * counts questionIds, so a blank nomination passed it and then tallied
           * into nothing at scoring time.
           */
          if (question.required) {
            throw new AppException('VALIDATION_FAILED', 'Name a colleague for that question');
          }
          continue;
        }
        if (subject === userId) {
          throw new AppException('VALIDATION_FAILED', 'You cannot nominate yourself');
        }
        // The picker only offers the shortlist; this is the same rule for a
        // client that did not use the picker.
        const shortlist = nominationCandidates(question.options);
        if (shortlist !== null && !shortlist.includes(subject)) {
          throw new AppException('VALIDATION_FAILED', 'That colleague is not a candidate in this survey');
        }
        nominated.add(subject);
      }
    }

    /*
     * Every nominee resolved in ONE query, and they must be people who can be
     * nominated: a uuid is a uuid, and `subjectUserId` has no foreign key that
     * would refuse an invented one. Checking each answer separately would be a
     * round trip per question for a shape that is nearly always one or two.
     */
    if (nominated.size > 0) {
      const eligible = await this.prisma.db.user.count({
        where: { id: { in: [...nominated] }, isActive: true, suspendedAt: null },
      });
      if (eligible !== nominated.size) {
        throw new AppException('VALIDATION_FAILED', 'That colleague cannot be nominated');
      }
    }

    /*
     * An answer with nothing in it is not an answer, and the database says so:
     * `SurveyAnswer_has_a_value` refuses an all-null row. A skipped optional
     * question therefore has to be dropped here rather than written — posting
     * `{ questionId }` for every question on the form is the natural thing for a
     * client to do, and it would fail on a constraint whose name explains
     * nothing to the person who was only trying to skip one.
     */
    const given = answers.filter(
      (a) => a.valueInt != null || a.valueText != null || a.subjectUserId != null,
    );

    const required = survey.questions.filter((q) => q.required);
    const answeredIds = new Set(given.map((a) => a.questionId));
    const missing = required.filter((q) => !answeredIds.has(q.id));
    if (missing.length > 0) {
      throw new AppException('VALIDATION_FAILED', `${missing.length} required question(s) unanswered`);
    }

    /**
     * TRUNCATED TO THE HOUR before storage.
     *
     * A precise timestamp is a re-identification vector: "the response that arrived
     * at 14:03:22" is one person if you know who was in a meeting at two. The hour
     * is enough to know a survey was answered during the window and not enough to
     * pick somebody out of a team of six.
     */
    const submittedAt = new Date(now);
    submittedAt.setUTCMinutes(0, 0, 0);

    return this.prisma.db.$transaction(async (tx) => {
      const existing = await tx.surveyResponse.findUnique({
        where: { surveyId_responderId: { surveyId, responderId: userId } },
        select: { id: true },
      });

      if (existing !== null) {
        // Replace, do not append. Answers cascade from the response row.
        await tx.surveyAnswer.deleteMany({ where: { responseId: existing.id } });
      }

      const response =
        existing ??
        (await tx.surveyResponse.create({
          data: { surveyId, responderId: userId, submittedAt },
          select: { id: true },
        }));

      if (existing !== null) {
        await tx.surveyResponse.update({ where: { id: response.id }, data: { submittedAt } });
      }

      await tx.surveyAnswer.createMany({
        data: given.map((a) => ({
          responseId: response.id,
          questionId: a.questionId,
          valueInt: a.valueInt ?? null,
          valueText: a.valueText ?? null,
          subjectUserId: a.subjectUserId ?? null,
        })),
      });

      return { questionsAnswered: given.length, replaced: existing !== null };
    });
  }

  // ── admin ─────────────────────────────────────────────────────────────────

  /**
   * Creates a survey and its questions in one transaction.
   *
   * `minResponsesToReveal` is SNAPSHOTTED from the request (which defaults from the
   * company setting) rather than read live at results time. Reading it live would
   * mean lowering the company default later retroactively reveals a survey that was
   * promised a higher floor — a promise made to the people who already answered.
   */
  async create(
    input: {
      slug: string;
      title: { en: string; fa: string };
      description: { en: string; fa: string };
      cadence: 'ONE_OFF' | 'MONTHLY' | 'QUARTERLY' | 'ANNUAL';
      opensAt: Date;
      closesAt: Date;
      audience: { departmentIds: string[]; roles: string[] };
      minResponsesToReveal: number;
      seasonId: string | null;
      questions: {
        /** Present on an edit; see `update`. Ignored by `create`. */
        id?: string | undefined;
        kind: 'SCALE' | 'SINGLE_CHOICE' | 'MULTI_CHOICE' | 'TEXT' | 'PEER_NOMINATION';
        prompt: { en: string; fa: string };
        options: Record<string, unknown> | null;
        required: boolean;
        sortOrder: number;
      }[];
    },
    actorId: string,
    fingerprint: RequestFingerprint,
  ) {
    const clash = await this.prisma.db.survey.findUnique({
      where: { slug: input.slug },
      select: { id: true },
    });
    if (clash !== null) throw new AppException('CONFLICT', 'A survey with that slug already exists');

    await this.normaliseNominations(input.questions);

    const floor = Math.max(
      input.minResponsesToReveal,
      // Never below the company setting, even if a caller asks: the setting is the
      // company's promise, and a survey may only be stricter than it.
      await this.settings.getInt('survey.minResponsesToReveal', SURVEY_DEFAULTS.minResponsesToReveal),
    );

    const created = await this.prisma.db.survey.create({
      data: {
        slug: input.slug,
        title: input.title,
        description: input.description,
        cadence: input.cadence,
        opensAt: input.opensAt,
        closesAt: input.closesAt,
        audience: input.audience,
        minResponsesToReveal: floor,
        seasonId: input.seasonId,
        createdBy: actorId,
        questions: {
          create: input.questions.map((q) => ({
            kind: q.kind,
            prompt: q.prompt,
            options: q.options === null ? Prisma.DbNull : (q.options as Prisma.InputJsonValue),
            required: q.required,
            sortOrder: q.sortOrder,
          })),
        },
      },
      include: { questions: { orderBy: { sortOrder: 'asc' } } },
    });

    await this.audit.record({
      action: AUDIT_ACTIONS.surveyCreated,
      entityType: 'Survey',
      entityId: created.id,
      actorId,
      after: { slug: created.slug, questions: created.questions.length, minResponsesToReveal: floor },
      fingerprint,
    });

    return created;
  }

  /**
   * Edits a survey — as far as the answers already given allow.
   *
   * ── Nobody has answered: everything is editable ─────────────────────────────
   *
   * The questions are replaced wholesale. There is nothing that references them
   * yet, so there is nothing to keep consistent.
   *
   * ── Somebody has answered: only the WORDS and the closing date ──────────────
   *
   * A survey that has collected answers is a record of what people were asked
   * and how they replied, and some edits would rewrite that record:
   *
   *   - adding, removing or reordering questions would attach answers to
   *     questions that were never asked, or orphan them;
   *   - changing a question from a scale to a name, or narrowing a shortlist,
   *     would leave answers that the new question cannot hold;
   *   - lowering the reveal floor would expose answers given under a promise of
   *     more privacy — the exact thing snapshotting it at creation prevents;
   *   - moving the opening date would place answers before the survey opened.
   *
   * So those are refused, loudly and by name. What stays editable is what can
   * be corrected without changing what anyone answered: the title, the
   * description, a typo in a question's wording, and when it closes.
   *
   * A SCORED survey is final: its results and badges have been computed from it.
   */
  async update(
    id: string,
    input: Parameters<SurveysService['create']>[0],
    actorId: string,
    fingerprint: RequestFingerprint,
  ) {
    const survey = await this.prisma.db.survey.findUnique({
      where: { id },
      include: {
        questions: { orderBy: { sortOrder: 'asc' } },
        _count: { select: { responses: true } },
      },
    });
    if (survey === null) throw new AppException('NOT_FOUND', 'No such survey');
    if (survey.status === 'SCORED') {
      throw new AppException('CONFLICT', 'A scored survey is final and cannot be edited');
    }

    const answered = survey._count.responses > 0;

    if (answered) {
      const refuse = (what: string): never => {
        throw new AppException(
          'CONFLICT',
          `People have already answered this survey, so ${what} can no longer change`,
        );
      };
      if (input.slug !== survey.slug) refuse('its slug');
      if (input.opensAt.getTime() !== survey.opensAt.getTime()) refuse('its opening date');
      if (input.minResponsesToReveal !== survey.minResponsesToReveal) refuse('its reveal threshold');
      if (input.questions.length !== survey.questions.length) refuse('the number of questions');
      input.questions.forEach((question, index) => {
        const existing = survey.questions[index];
        if (existing === undefined || question.id !== existing.id) {
          return refuse('the order of the questions');
        }
        if (question.kind !== existing.kind) refuse('what kind of answer a question takes');
        const before = nominationCandidates(existing.options);
        const after = nominationCandidates(question.options);
        if (JSON.stringify(before) !== JSON.stringify(after)) refuse('who can be named');
      });
    } else {
      if (input.slug !== survey.slug) {
        const clash = await this.prisma.db.survey.findUnique({
          where: { slug: input.slug },
          select: { id: true },
        });
        if (clash !== null) throw new AppException('CONFLICT', 'A survey with that slug already exists');
      }
      await this.normaliseNominations(input.questions);
    }

    const floor = answered
      ? survey.minResponsesToReveal
      : Math.max(
          input.minResponsesToReveal,
          await this.settings.getInt('survey.minResponsesToReveal', SURVEY_DEFAULTS.minResponsesToReveal),
        );

    const updated = await this.prisma.db.$transaction(async (tx) => {
      if (answered) {
        // Wording only, matched by id — the check above guarantees the ids line up.
        for (const [index, question] of input.questions.entries()) {
          // Matched by POSITION to the stored row, whose id the check above
          // already required the input to repeat.
          const existing = survey.questions[index];
          if (existing === undefined) continue;
          await tx.surveyQuestion.update({
            where: { id: existing.id },
            data: { prompt: question.prompt },
          });
        }
      } else {
        await tx.surveyQuestion.deleteMany({ where: { surveyId: id } });
        await tx.surveyQuestion.createMany({
          data: input.questions.map((q, index) => ({
            surveyId: id,
            kind: q.kind,
            prompt: q.prompt,
            options: q.options === null ? Prisma.DbNull : (q.options as Prisma.InputJsonValue),
            required: q.required,
            sortOrder: index,
          })),
        });
      }

      return tx.survey.update({
        where: { id },
        data: {
          title: input.title,
          description: input.description,
          cadence: input.cadence,
          closesAt: input.closesAt,
          ...(answered
            ? {}
            : {
                slug: input.slug,
                opensAt: input.opensAt,
                audience: input.audience,
                minResponsesToReveal: floor,
                seasonId: input.seasonId,
              }),
        },
        include: { questions: { orderBy: { sortOrder: 'asc' } } },
      });
    });

    await this.audit.record({
      action: AUDIT_ACTIONS.surveyUpdated,
      entityType: 'Survey',
      entityId: id,
      actorId,
      before: {
        slug: survey.slug,
        title: survey.title,
        closesAt: survey.closesAt,
        questions: survey.questions.map((q) => ({ kind: q.kind, prompt: q.prompt })),
      },
      after: {
        slug: updated.slug,
        title: updated.title,
        closesAt: updated.closesAt,
        questions: updated.questions.map((q) => ({ kind: q.kind, prompt: q.prompt })),
        answered,
      },
      fingerprint,
    });

    return updated;
  }

  /**
   * A nomination's shortlist, checked before anything is written — on create and
   * on edit alike. Mutates the questions it is given into their stored form.
   */
  private async normaliseNominations(
    questions: { kind: string; options: Record<string, unknown> | null }[],
  ): Promise<void> {
    /*
     * A nomination's shortlist, checked before anything is written.
     *
     * `options` is free JSON as far as the schema is concerned, so this is the
     * only thing standing between an administrator's typo — or a stale editor
     * holding somebody who has since left — and a survey whose ballot offers a
     * person nobody can vote for. Every id must be somebody who could be
     * nominated TODAY: active, not suspended, a person rather than a service
     * account. `null` (everyone) needs no check; it is resolved at answer time.
     */
    for (const question of questions) {
      if (question.kind !== 'PEER_NOMINATION') continue;
      const shortlist = nominationCandidates(question.options);
      if (shortlist === null) {
        question.options = null;
        continue;
      }
      if (shortlist.length < MIN_NOMINATION_CANDIDATES) {
        throw new AppException(
          'VALIDATION_FAILED',
          `A nomination needs at least ${MIN_NOMINATION_CANDIDATES} candidates`,
        );
      }
      const eligible = await this.prisma.db.user.count({
        where: {
          id: { in: shortlist },
          isActive: true,
          suspendedAt: null,
          isServiceAccount: false,
        },
      });
      if (eligible !== shortlist.length) {
        throw new AppException(
          'VALIDATION_FAILED',
          'One of those candidates cannot be nominated — they may have left or been suspended',
        );
      }
      // Stored normalised: de-duplicated, and nothing else riding along in the JSON.
      question.options = { candidates: shortlist };
    }

  }

  async listForAdmin() {
    return this.prisma.db.survey.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        questions: { orderBy: { sortOrder: 'asc' } },
        // A COUNT of responses, never the responses themselves. This is the only
        // shape in which an admin surface may learn anything about participation.
        _count: { select: { responses: true } },
      },
    });
  }

  /**
   * The results an admin may see: aggregates, with the k-anonymity floor applied.
   *
   * Reads `SurveyAggregate` and nothing else. Computing on demand would let a narrow
   * enough filter identify one person, which is exactly what materialising the
   * aggregates once — with the floor already applied — prevents.
   */
  async resultsFor(surveyId: string) {
    const survey = await this.prisma.db.survey.findUnique({
      where: { id: surveyId },
      include: {
        questions: { orderBy: { sortOrder: 'asc' } },
        _count: { select: { responses: true } },
      },
    });
    if (survey === null) throw new AppException('NOT_FOUND', 'No such survey');

    const decision = canReveal({
      responses: survey._count.responses,
      minResponsesToReveal: survey.minResponsesToReveal,
    });

    if (!decision.reveal) {
      // Nothing at all — not rounded, not "fewer than 5 said yes". The screen is
      // told how many more are needed so it can say so plainly.
      return {
        survey: { id: survey.id, slug: survey.slug, title: survey.title, status: survey.status },
        revealed: false as const,
        responses: decision.responses,
        required: decision.required,
        questions: [],
      };
    }

    const aggregates = await this.prisma.db.surveyAggregate.findMany({
      where: { surveyId },
      orderBy: [{ questionId: 'asc' }, { count: 'desc' }],
    });
    const byQuestion = new Map<string, typeof aggregates>();
    for (const row of aggregates) {
      const list = byQuestion.get(row.questionId) ?? [];
      list.push(row);
      byQuestion.set(row.questionId, list);
    }

    /*
     * A nomination bucket is a USER ID, and a screen cannot render one.
     *
     * The aggregate table is deliberately generic — "all", a choice value, or a
     * userId — so resolving the last of those belongs here rather than in a
     * client that would have to know which kinds produce which buckets and then
     * fetch a directory to find out.
     *
     * One query for every nomination across the survey, not one per bucket:
     * "best colleague" in a company of 72 can produce 70 buckets, and a lookup
     * each would be 70 round trips to draw one chart.
     */
    const nomineeIds = survey.questions
      .filter((question) => question.kind === 'PEER_NOMINATION')
      .flatMap((question) => (byQuestion.get(question.id) ?? []).map((row) => row.bucket));

    const nominees =
      nomineeIds.length === 0
        ? []
        : await this.prisma.db.user.findMany({
            where: { id: { in: [...new Set(nomineeIds)] } },
            select: { id: true, displayName: true, avatarUrl: true, samAccountName: true },
          });
    const byId = new Map(nominees.map((user) => [user.id, user]));

    return {
      survey: { id: survey.id, slug: survey.slug, title: survey.title, status: survey.status },
      revealed: true as const,
      responses: survey._count.responses,
      questions: survey.questions.map((question) => ({
        id: question.id,
        kind: question.kind,
        prompt: question.prompt,
        // Free text is NEVER surfaced to an admin. A verbatim comment in a company
        // of 72 is identifiable by voice alone, and promising otherwise would be
        // the same lie ADR-0005 exists to avoid.
        buckets: (question.kind === 'TEXT' ? [] : (byQuestion.get(question.id) ?? [])).map(
          (row) => ({
            bucket: row.bucket,
            count: row.count,
            score: row.score,
            /*
             * Present only for a nomination, and null for somebody who has since
             * left: the aggregate is a historical fact and the account may be
             * gone, so the chart shows the count either way rather than dropping
             * a row that was really cast.
             */
            user: question.kind === 'PEER_NOMINATION' ? (byId.get(row.bucket) ?? null) : null,
          }),
        ),
      })),
    };
  }

  async setStatus(
    surveyId: string,
    status: SurveyStatus,
    actorId: string,
    fingerprint: RequestFingerprint,
  ) {
    const before = await this.prisma.db.survey.findUnique({ where: { id: surveyId } });
    if (before === null) throw new AppException('NOT_FOUND', 'No such survey');
    if (before.status === 'SCORED') {
      throw new AppException('CONFLICT', 'A scored survey is finished and cannot be reopened');
    }

    const after = await this.prisma.db.survey.update({
      where: { id: surveyId },
      data: { status },
    });

    await this.audit.record({
      action: AUDIT_ACTIONS.surveyStatusChanged,
      entityType: 'Survey',
      entityId: surveyId,
      actorId,
      before: { status: before.status },
      after: { status },
      fingerprint,
    });

    return after;
  }

  // ── scoring ───────────────────────────────────────────────────────────────

  /**
   * Computes the aggregates for a closed survey. Safe to run repeatedly.
   *
   * Aggregates are UPSERTED on `(questionId, bucket)` rather than deleted and
   * rebuilt: a rebuild has a window in which the results are half-written, and an
   * admin refreshing during that window sees numbers that were never true.
   */
  async score(surveyId: string, actorId: string, fingerprint: RequestFingerprint) {
    const survey = await this.prisma.db.survey.findUnique({
      where: { id: surveyId },
      include: { questions: true, _count: { select: { responses: true } } },
    });
    if (survey === null) throw new AppException('NOT_FOUND', 'No such survey');
    if (survey.status === 'OPEN') {
      throw new AppException('CONFLICT', 'Close the survey before scoring it');
    }

    const computedAt = new Date();
    let buckets = 0;

    for (const question of survey.questions) {
      if (question.kind === 'TEXT') continue; // never aggregated, by design

      const answers = await this.prisma.db.surveyAnswer.findMany({
        where: { questionId: question.id },
        select: { valueInt: true, valueText: true, subjectUserId: true },
      });

      if (question.kind === 'SCALE') {
        const values = answers.map((a) => a.valueInt).filter((v): v is number => v !== null);
        await this.upsertAggregate(surveyId, question.id, 'all', values.length, meanScore(values), computedAt);
        buckets++;
        continue;
      }

      const raw =
        question.kind === 'PEER_NOMINATION'
          ? answers.map((a) => a.subjectUserId).filter((v): v is string => v !== null)
          : answers.map((a) => a.valueText).filter((v): v is string => v !== null);

      for (const row of tally(raw)) {
        await this.upsertAggregate(surveyId, question.id, row.bucket, row.count, null, computedAt);
        buckets++;
      }
    }

    const awarded = await this.awardAchievements(survey.id);

    await this.prisma.db.survey.update({
      where: { id: surveyId },
      data: { status: 'SCORED', scoredAt: computedAt },
    });

    await this.audit.record({
      action: AUDIT_ACTIONS.surveyScored,
      entityType: 'Survey',
      entityId: surveyId,
      actorId,
      after: { responses: survey._count.responses, buckets, badgesAwarded: awarded },
      fingerprint,
    });

    this.logger.log(
      { surveyId, responses: survey._count.responses, buckets, awarded },
      'Survey scored',
    );
    return { responses: survey._count.responses, buckets, badgesAwarded: awarded };
  }

  private async upsertAggregate(
    surveyId: string,
    questionId: string,
    bucket: string,
    count: number,
    score: number | null,
    computedAt: Date,
  ): Promise<void> {
    await this.prisma.db.surveyAggregate.upsert({
      where: { questionId_bucket: { questionId, bucket } },
      create: { surveyId, questionId, bucket, count, score, computedAt },
      update: { count, score, computedAt },
    });
  }

  /**
   * Awards the survey-derived badges.
   *
   * Goes through the SAME `SystemGrant` anchor as the celebration grants, which is
   * the whole reason the criteria extend `Badge.criteria` rather than forming a
   * parallel system: the awarding path is the one already proven not to double-pay.
   *
   * `UserBadge`'s `@@unique([userId, badgeId, seasonId])` is the second constraint.
   * Re-scoring a survey awards nobody twice.
   */
  private async awardAchievements(surveyId: string): Promise<number> {
    const survey = await this.prisma.db.survey.findUniqueOrThrow({
      where: { id: surveyId },
      include: { questions: true, _count: { select: { responses: true } } },
    });

    const badges = await this.prisma.db.badge.findMany({ where: { isActive: true } });
    let awarded = 0;

    for (const badge of badges) {
      const criteria = badge.criteria as { kind?: string; surveySlug?: string; topN?: number; threshold?: number; minScore?: number };
      if (criteria.surveySlug !== undefined && criteria.surveySlug !== survey.slug) continue;

      let winners: string[] = [];

      if (criteria.kind === 'SURVEY_TOP_RATED') {
        const nominationQuestions = survey.questions.filter((q) => q.kind === 'PEER_NOMINATION');
        for (const question of nominationQuestions) {
          const rows = await this.prisma.db.surveyAggregate.findMany({
            where: { questionId: question.id },
            select: { bucket: true, count: true },
          });
          winners.push(
            ...topRated(
              rows.map((r) => ({ userId: r.bucket, count: r.count })),
              {
                topN: criteria.topN ?? 1,
                totalResponses: survey._count.responses,
                minResponsesToReveal: survey.minResponsesToReveal,
              },
            ),
          );
        }
      }

      if (criteria.kind === 'SURVEY_PARTICIPATION') {
        // Everyone who answered. The count itself is the achievement, and it is the
        // one place a responder id legitimately drives an outcome — which is exactly
        // the trade ADR-0005 documents.
        const responders = await this.prisma.db.surveyResponse.findMany({
          where: { surveyId },
          select: { responderId: true },
        });
        winners = responders.map((r) => r.responderId);
      }

      for (const userId of new Set(winners)) {
        const created = await this.prisma.db.userBadge
          .create({
            data: {
              userId,
              badgeId: badge.id,
              seasonId: survey.seasonId,
              progress: { surveySlug: survey.slug },
            },
          })
          .catch((error: unknown) => {
            // P2002 is the healthy re-run path: already awarded.
            if (isUniqueViolation(error)) return null;
            throw error;
          });

        if (created !== null) awarded++;
      }
    }

    return awarded;
  }
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  );
}
