import { randomUUID } from 'node:crypto';

import { beforeEach, describe, expect, it } from 'vitest';

import { AuditService } from '../../src/audit/audit.service.js';
import { SettingsService } from '../../src/settings/settings.service.js';
import { SurveysService } from '../../src/surveys/surveys.service.js';
import { makeUser, prisma } from '../setup/db.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * Editing a survey — as far as the answers already given allow.
 *
 * Before anybody answers, a survey is a draft of a question and everything can
 * change. After, it is a record of what people were asked and how they replied,
 * and only the edits that cannot rewrite that record are allowed: the title,
 * the description, a question's wording, and the closing date.
 */
describe('editing a survey', () => {
  let surveys: SurveysService;
  let admin: { id: string };
  const fp = { ip: null, userAgent: null };

  beforeEach(async () => {
    const db = { db: prisma } as unknown as PrismaService;
    surveys = new SurveysService(db, new SettingsService(db), new AuditService(db));
    admin = await makeUser();
  });

  function input(overrides: Partial<Parameters<SurveysService['create']>[0]> = {}) {
    return {
      slug: `edit-${randomUUID().slice(0, 8)}`,
      title: { en: 'Employee of the year', fa: 'کارمند سال' },
      description: { en: 'Name one colleague', fa: 'یک همکار را نام ببر' },
      cadence: 'ONE_OFF' as const,
      opensAt: new Date(Date.now() - 3600_000),
      closesAt: new Date(Date.now() + 86_400_000),
      audience: { departmentIds: [], roles: [] },
      minResponsesToReveal: 5,
      seasonId: null,
      questions: [
        {
          kind: 'PEER_NOMINATION' as const,
          prompt: { en: 'Who?', fa: 'چه کسی؟' },
          options: null,
          required: true,
          sortOrder: 0,
        },
      ],
      ...overrides,
    };
  }

  /** The survey as the editor would send it back: same fields, question ids included. */
  async function asSent(id: string) {
    const s = await prisma.survey.findUniqueOrThrow({
      where: { id },
      include: { questions: { orderBy: { sortOrder: 'asc' } } },
    });
    return {
      slug: s.slug,
      title: s.title as { en: string; fa: string },
      description: s.description as { en: string; fa: string },
      cadence: s.cadence,
      opensAt: s.opensAt,
      closesAt: s.closesAt,
      audience: { departmentIds: [], roles: [] },
      minResponsesToReveal: s.minResponsesToReveal,
      seasonId: null,
      questions: s.questions.map((q) => ({
        id: q.id,
        kind: q.kind,
        prompt: q.prompt as { en: string; fa: string },
        options: (q.options ?? null) as Record<string, unknown> | null,
        required: q.required,
        sortOrder: q.sortOrder,
      })),
    };
  }

  async function answeredSurvey() {
    const created = await surveys.create(input(), admin.id, fp);
    await prisma.survey.update({ where: { id: created.id }, data: { status: 'OPEN' } });
    const voter = await makeUser();
    const nominee = await makeUser();
    await surveys.respond(voter.id, created.id, [
      { questionId: created.questions[0]!.id, subjectUserId: nominee.id },
    ]);
    return created;
  }

  it('changes EVERYTHING before anyone has answered, questions included', async () => {
    const created = await surveys.create(input(), admin.id, fp);
    const sent = await asSent(created.id);

    const updated = await surveys.update(
      created.id,
      {
        ...sent,
        slug: `renamed-${randomUUID().slice(0, 8)}`,
        minResponsesToReveal: 8,
        questions: [
          { ...sent.questions[0]!, prompt: { en: 'Best teammate?', fa: 'بهترین هم‌تیمی؟' } },
          { kind: 'PEER_NOMINATION', prompt: { en: 'Best newcomer?', fa: 'بهترین تازه‌وارد؟' }, options: null, required: true, sortOrder: 1 },
        ],
      },
      admin.id,
      fp,
    );

    expect(updated.slug).toMatch(/^renamed-/);
    expect(updated.minResponsesToReveal).toBe(8);
    expect(updated.questions.map((q) => (q.prompt as { en: string }).en)).toEqual([
      'Best teammate?',
      'Best newcomer?',
    ]);
  });

  it('records the edit in the change log', async () => {
    const created = await surveys.create(input(), admin.id, fp);
    await surveys.update(created.id, { ...(await asSent(created.id)), title: { en: 'Renamed', fa: 'تغییر نام' } }, admin.id, fp);

    const row = await prisma.auditLog.findFirst({
      where: { action: 'admin.survey.updated', entityId: created.id },
    });
    expect(row).not.toBeNull();
  });

  it('REWORDS AN ANSWERED QUESTION without detaching the answers from it', async () => {
    const created = await answeredSurvey();
    const sent = await asSent(created.id);
    const questionId = created.questions[0]!.id;

    await surveys.update(
      created.id,
      {
        ...sent,
        title: { en: 'Employee of 1405', fa: 'کارمند ۱۴۰۵' },
        closesAt: new Date(Date.now() + 7 * 86_400_000),
        questions: [{ ...sent.questions[0]!, prompt: { en: 'Who, fixed typo?', fa: 'چه کسی؟' } }],
      },
      admin.id,
      fp,
    );

    const question = await prisma.surveyQuestion.findUniqueOrThrow({ where: { id: questionId } });
    expect((question.prompt as { en: string }).en).toBe('Who, fixed typo?');
    // Same question row, so the answer is still attached to it.
    expect(await prisma.surveyAnswer.count({ where: { questionId } })).toBe(1);
  });

  describe('once people have answered, REFUSES', () => {
    it('adding a question', async () => {
      const created = await answeredSurvey();
      const sent = await asSent(created.id);
      await expect(
        surveys.update(
          created.id,
          {
            ...sent,
            questions: [
              ...sent.questions,
              { kind: 'PEER_NOMINATION', prompt: { en: 'More?', fa: 'بیشتر؟' }, options: null, required: true, sortOrder: 1 },
            ],
          },
          admin.id,
          fp,
        ),
      ).rejects.toThrow(/number of questions/);
    });

    it('lowering the reveal threshold — it would expose answers given under a higher one', async () => {
      const created = await answeredSurvey();
      await expect(
        surveys.update(created.id, { ...(await asSent(created.id)), minResponsesToReveal: 2 }, admin.id, fp),
      ).rejects.toThrow(/reveal threshold/);
    });

    it('narrowing who can be named', async () => {
      const created = await answeredSurvey();
      const sent = await asSent(created.id);
      const a = await makeUser();
      const b = await makeUser();
      await expect(
        surveys.update(
          created.id,
          { ...sent, questions: [{ ...sent.questions[0]!, options: { candidates: [a.id, b.id] } }] },
          admin.id,
          fp,
        ),
      ).rejects.toThrow(/who can be named/);
    });

    it('changing what a question takes', async () => {
      const created = await answeredSurvey();
      const sent = await asSent(created.id);
      await expect(
        surveys.update(
          created.id,
          { ...sent, questions: [{ ...sent.questions[0]!, kind: 'SCALE', options: { min: 1, max: 5 } }] },
          admin.id,
          fp,
        ),
      ).rejects.toThrow(/what kind of answer/);
    });

    it('moving the opening date', async () => {
      const created = await answeredSurvey();
      await expect(
        surveys.update(
          created.id,
          { ...(await asSent(created.id)), opensAt: new Date(Date.now() - 7 * 86_400_000) },
          admin.id,
          fp,
        ),
      ).rejects.toThrow(/opening date/);
    });
  });

  it('REFUSES ANY EDIT TO A SCORED SURVEY — its results and badges came from it', async () => {
    const created = await surveys.create(input(), admin.id, fp);
    await prisma.survey.update({ where: { id: created.id }, data: { status: 'SCORED' } });
    await expect(
      surveys.update(created.id, { ...(await asSent(created.id)), title: { en: 'x', fa: 'x' } }, admin.id, fp),
    ).rejects.toThrow(/scored survey is final/);
  });
});
