import { randomUUID } from 'node:crypto';

import { beforeEach, describe, expect, it } from 'vitest';

import { AuditService } from '../../src/audit/audit.service.js';
import { SettingsService } from '../../src/settings/settings.service.js';
import { SurveysService } from '../../src/surveys/surveys.service.js';
import { submitResponseSchema } from '../../src/contracts/survey.contracts.js';
import { makeUser, prisma } from '../setup/db.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * "Best employee of the year" — a survey whose options are the company.
 *
 * The model has always supported it: the answer stores a userId, the aggregate
 * buckets by person, and a badge is awarded for winning one. What it never had
 * was anything checking that the userId means somebody, or anything turning a
 * bucket back into a name — so a nomination could be cast at a uuid nobody owns
 * and an administrator's results screen would show a column of raw uuids.
 */
describe('nominating a colleague', () => {
  let surveys: SurveysService;
  let admin: { id: string };
  let surveyId: string;
  let questionId: string;

  async function openSurvey(required: boolean): Promise<{ id: string; questionId: string }> {
    const survey = await prisma.survey.create({
      data: {
        slug: `best-${randomUUID().slice(0, 8)}`,
        title: { en: 'Employee of the year', fa: 'کارمند سال' },
        description: { en: 'Name one colleague', fa: 'یک همکار را نام ببر' },
        opensAt: new Date(Date.now() - 3600_000),
        closesAt: new Date(Date.now() + 3600_000),
        minResponsesToReveal: 2,
        createdBy: admin.id,
        status: 'OPEN',
        questions: {
          create: [
            {
              kind: 'PEER_NOMINATION',
              prompt: { en: 'Who was the employee of the year?', fa: 'کارمند سال چه کسی بود؟' },
              required,
              sortOrder: 0,
            },
          ],
        },
      },
      include: { questions: true },
    });
    return { id: survey.id, questionId: survey.questions[0]!.id };
  }

  beforeEach(async () => {
    const prismaService = { db: prisma } as unknown as PrismaService;
    surveys = new SurveysService(
      prismaService,
      new SettingsService(prismaService),
      new AuditService(prismaService),
    );
    admin = await makeUser();
    const opened = await openSurvey(true);
    surveyId = opened.id;
    questionId = opened.questionId;
  });

  it('records the nomination', async () => {
    const voter = await makeUser();
    const winner = await makeUser({ displayName: 'Maryam Sadeghi' });

    await surveys.respond(voter.id, surveyId, [{ questionId, subjectUserId: winner.id }]);

    const stored = await prisma.surveyAnswer.findFirst({ where: { questionId } });
    expect(stored?.subjectUserId).toBe(winner.id);
  });

  it('REFUSES A REQUIRED NOMINATION THAT NAMES NOBODY', async () => {
    /*
     * The required-question check counts questionIds, so an answer row carrying
     * a null subject satisfied it. The response was accepted, the person was
     * marked as having replied, and scoring tallied their vote into nothing —
     * a silently discarded ballot, which is the one failure a vote must not have.
     */
    const voter = await makeUser();

    await expect(
      surveys.respond(voter.id, surveyId, [{ questionId, subjectUserId: null }]),
    ).rejects.toThrow(/Name a colleague/i);

    expect(await prisma.surveyResponse.count({ where: { surveyId } })).toBe(0);
  });

  it('allows an OPTIONAL nomination to be skipped', async () => {
    const optional = await openSurvey(false);
    const voter = await makeUser();

    await surveys.respond(voter.id, optional.id, [
      { questionId: optional.questionId, subjectUserId: null },
    ]);

    expect(await prisma.surveyResponse.count({ where: { surveyId: optional.id } })).toBe(1);
  });

  it('REFUSES A NOMINATION AT A USER ID THAT IS NOBODY', async () => {
    // `subjectUserId` is `SetNull`, not `Restrict`: the column accepts any uuid,
    // so nothing in the database would have stopped this.
    const voter = await makeUser();

    await expect(
      surveys.respond(voter.id, surveyId, [{ questionId, subjectUserId: randomUUID() }]),
    ).rejects.toThrow(/cannot be nominated/i);
  });

  it('REFUSES A NOMINATION OF SOMEBODY DEACTIVATED', async () => {
    const voter = await makeUser();
    const leaver = await makeUser();
    await prisma.user.update({ where: { id: leaver.id }, data: { isActive: false } });

    await expect(
      surveys.respond(voter.id, surveyId, [{ questionId, subjectUserId: leaver.id }]),
    ).rejects.toThrow(/cannot be nominated/i);
  });

  it('refuses a self-nomination', async () => {
    const voter = await makeUser();

    await expect(
      surveys.respond(voter.id, surveyId, [{ questionId, subjectUserId: voter.id }]),
    ).rejects.toThrow(/nominate yourself/i);
  });

  it('RESOLVES EACH BUCKET TO A PERSON, so results are names and not uuids', async () => {
    const winner = await makeUser({ displayName: 'Maryam Sadeghi' });
    const second = await makeUser({ displayName: 'Nima Tehrani' });

    for (const subject of [winner, winner, second]) {
      const voter = await makeUser();
      await surveys.respond(voter.id, surveyId, [{ questionId, subjectUserId: subject.id }]);
    }

    await prisma.survey.update({ where: { id: surveyId }, data: { status: 'CLOSED' } });
    await surveys.score(surveyId, admin.id, { ip: null, userAgent: null });

    const results = await surveys.resultsFor(surveyId);
    expect(results.revealed).toBe(true);

    const buckets = results.questions[0]?.buckets ?? [];
    expect(buckets.map((b) => [b.user?.displayName, b.count])).toEqual([
      ['Maryam Sadeghi', 2],
      ['Nima Tehrani', 1],
    ]);
  });

  it('still names a nominee who has since left the company', async () => {
    /*
     * "Left" means DEACTIVATED, which is how anybody leaves here: sync clears
     * `isActive` and the row stays. Last year's winner has to keep their name on
     * last year's result — an administrator opening a scored survey to a column
     * of uuids has been shown the data and told nothing.
     *
     * (Deleting the row outright is not a case this has to handle, and cannot
     * be: `subjectUserId` is `SetNull`, so a delete tries to blank a column that
     * `SurveyAnswer_has_a_value` requires, and Postgres refuses the delete.)
     */
    const leaver = await makeUser({ displayName: 'Departed Colleague' });
    for (let i = 0; i < 2; i++) {
      const voter = await makeUser();
      await surveys.respond(voter.id, surveyId, [{ questionId, subjectUserId: leaver.id }]);
    }

    await prisma.survey.update({ where: { id: surveyId }, data: { status: 'CLOSED' } });
    await surveys.score(surveyId, admin.id, { ip: null, userAgent: null });
    await prisma.user.update({ where: { id: leaver.id }, data: { isActive: false } });

    const buckets = (await surveys.resultsFor(surveyId)).questions[0]?.buckets ?? [];
    expect(buckets).toHaveLength(1);
    expect(buckets[0]?.count).toBe(2);
    expect(buckets[0]?.user?.displayName).toBe('Departed Colleague');
  });

  it('writes NO answer row for a skipped optional question', async () => {
    // `SurveyAnswer_has_a_value` refuses an all-null row, so posting one for a
    // question somebody skipped would fail on a constraint rather than be ignored.
    const optional = await openSurvey(false);
    const voter = await makeUser();

    await surveys.respond(voter.id, optional.id, [
      { questionId: optional.questionId, subjectUserId: null },
    ]);

    expect(await prisma.surveyAnswer.count({ where: { questionId: optional.questionId } })).toBe(0);
  });

  it('leaves `user` null on a scale question, so a screen cannot read one into it', async () => {
    const survey = await prisma.survey.create({
      data: {
        slug: `scale-${randomUUID().slice(0, 8)}`,
        title: { en: 'Pulse', fa: 'نبض' },
        description: { en: 'x', fa: 'x' },
        opensAt: new Date(Date.now() - 3600_000),
        closesAt: new Date(Date.now() + 3600_000),
        minResponsesToReveal: 2,
        createdBy: admin.id,
        status: 'OPEN',
        questions: {
          create: [
            { kind: 'SCALE', prompt: { en: 'Rate', fa: 'امتیاز' }, options: { min: 1, max: 5 } },
          ],
        },
      },
      include: { questions: true },
    });
    const scaleQuestion = survey.questions[0]!.id;

    for (const value of [4, 5]) {
      const voter = await makeUser();
      await surveys.respond(voter.id, survey.id, [{ questionId: scaleQuestion, valueInt: value }]);
    }
    await prisma.survey.update({ where: { id: survey.id }, data: { status: 'CLOSED' } });
    await surveys.score(survey.id, admin.id, { ip: null, userAgent: null });

    const buckets = (await surveys.resultsFor(survey.id)).questions[0]?.buckets ?? [];
    expect(buckets[0]?.user).toBeNull();
  });
});

/**
 * The submit schema is `.strict()`, which makes the field NAMES part of the
 * contract rather than a detail either side can spell as it likes.
 *
 * The web client sent `{ questionId, scale }` — names the schema has never
 * accepted — so every answer from that screen was rejected as an unknown key and
 * no survey in the product could be answered at all. A strict schema fails
 * loudly at the edge and silently in a type that was simply written wrong.
 */
describe('the shape a client must send', () => {
  it('accepts a scale answer', () => {
    const parsed = submitResponseSchema.safeParse({
      answers: [{ questionId: randomUUID(), valueInt: 4 }],
    });
    expect(parsed.success).toBe(true);
  });

  it('accepts a nomination', () => {
    const parsed = submitResponseSchema.safeParse({
      answers: [{ questionId: randomUUID(), subjectUserId: randomUUID() }],
    });
    expect(parsed.success).toBe(true);
  });

  it('REJECTS the `scale` key the web client used to send', () => {
    const parsed = submitResponseSchema.safeParse({
      answers: [{ questionId: randomUUID(), scale: 4 }],
    });
    expect(parsed.success).toBe(false);
  });
});

/**
 * The shortlist: every employee by default, narrowed by unticking.
 *
 * The editor ticks everybody and saves that as `null`, resolved at answer time,
 * so a joiner is still a candidate. Once somebody is unticked it stores an
 * explicit list, and then that list is the ballot — on the server, not only in
 * the picker, because a client that skips the picker can post any uuid.
 */
describe('a nomination shortlist', () => {
  let surveys: SurveysService;
  let admin: { id: string };

  beforeEach(async () => {
    const prismaService = { db: prisma } as unknown as PrismaService;
    surveys = new SurveysService(
      prismaService,
      new SettingsService(prismaService),
      new AuditService(prismaService),
    );
    admin = await makeUser();
  });

  async function create(options: Record<string, unknown> | null) {
    return surveys.create(
      {
        slug: `short-${randomUUID().slice(0, 8)}`,
        title: { en: 'Employee of the year', fa: 'کارمند سال' },
        description: { en: 'Name one colleague', fa: 'یک همکار را نام ببر' },
        cadence: 'ONE_OFF',
        opensAt: new Date(Date.now() - 3600_000),
        closesAt: new Date(Date.now() + 3600_000),
        audience: { departmentIds: [], roles: [] },
        minResponsesToReveal: 2,
        seasonId: null,
        questions: [
          {
            kind: 'PEER_NOMINATION',
            prompt: { en: 'Who?', fa: 'چه کسی؟' },
            options,
            required: true,
            sortOrder: 0,
          },
        ],
      },
      admin.id,
      { ip: null, userAgent: null },
    );
  }

  it('stores EVERYONE as null, so a joiner is still a candidate', async () => {
    const survey = await create(null);
    expect(survey.questions[0]?.options).toBeNull();
  });

  it('stores an explicit shortlist, de-duplicated', async () => {
    const a = await makeUser();
    const b = await makeUser();
    const survey = await create({ candidates: [a.id, b.id, a.id] });
    expect(survey.questions[0]?.options).toEqual({ candidates: [a.id, b.id] });
  });

  it('REFUSES a shortlist of one — that is an announcement, not a vote', async () => {
    const a = await makeUser();
    await expect(create({ candidates: [a.id] })).rejects.toThrow(/at least 2/i);
  });

  it('REFUSES a candidate who has left', async () => {
    const a = await makeUser();
    const gone = await makeUser();
    await prisma.user.update({ where: { id: gone.id }, data: { isActive: false } });
    await expect(create({ candidates: [a.id, gone.id] })).rejects.toThrow(/cannot be nominated/i);
  });

  it('REFUSES A VOTE FOR SOMEBODY OFF THE SHORTLIST, whatever the client sent', async () => {
    const a = await makeUser();
    const b = await makeUser();
    const outsider = await makeUser();
    const survey = await create({ candidates: [a.id, b.id] });
    await prisma.survey.update({ where: { id: survey.id }, data: { status: 'OPEN' } });
    const questionId = survey.questions[0]!.id;

    const voter = await makeUser();
    await expect(
      surveys.respond(voter.id, survey.id, [{ questionId, subjectUserId: outsider.id }]),
    ).rejects.toThrow(/not a candidate/i);

    await surveys.respond(voter.id, survey.id, [{ questionId, subjectUserId: a.id }]);
    expect(await prisma.surveyAnswer.count({ where: { questionId, subjectUserId: a.id } })).toBe(1);
  });

  it('accepts anyone on an everyone-survey, including somebody who joined after it was written', async () => {
    const survey = await create(null);
    await prisma.survey.update({ where: { id: survey.id }, data: { status: 'OPEN' } });
    const joiner = await makeUser();
    const voter = await makeUser();

    await surveys.respond(voter.id, survey.id, [
      { questionId: survey.questions[0]!.id, subjectUserId: joiner.id },
    ]);
    expect(await prisma.surveyResponse.count({ where: { surveyId: survey.id } })).toBe(1);
  });
});
