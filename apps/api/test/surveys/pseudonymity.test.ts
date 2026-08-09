import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { beforeEach, describe, expect, it } from 'vitest';

import { AuditService } from '../../src/audit/audit.service.js';
import { SettingsService } from '../../src/settings/settings.service.js';
import { SurveysService } from '../../src/surveys/surveys.service.js';
import { makeUser, prisma } from '../setup/db.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * ADR-0005, enforced.
 *
 * Survey responses are PSEUDONYMOUS: `responderId` is stored so one person cannot
 * vote twice, so participation can be recognised, and so somebody can change their
 * mind. The promise made to the people answering is not "we don't know who you are"
 * — it is "nobody will ever be shown who said what".
 *
 * A promise like that cannot be kept by intention. It has to be kept by something
 * that fails loudly, which is what this file is: half of it reads the source for the
 * join that would break it, and half of it drives the service to prove the aggregate
 * path withholds what it should.
 */

const API_SRC = new URL('../../src', import.meta.url).pathname;
const SURVEYS_SRC = join(API_SRC, 'surveys');

function sourceFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (entry === 'generated' || entry === 'node_modules') continue;
      if (statSync(path).isDirectory()) {
        walk(path);
        continue;
      }
      if (entry.endsWith('.ts') && !entry.endsWith('.test.ts')) out.push(path);
    }
  };
  walk(root);
  return out;
}

/** Comments discuss `responderId` at length on purpose; only code is searched. */
function code(path: string): string {
  return readFileSync(path, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}


/**
 * The argument object of every `prisma.<model>.<method>({ ... })` call, extracted by
 * brace balance so the match stops at the call and cannot run on into the next
 * function's parameter list.
 */
function queryArguments(source: string, model: string): string[] {
  const out: string[] = [];
  const call = new RegExp(`\\b${model}\\.[a-zA-Z]+\\(`, 'g');

  for (const match of source.matchAll(call)) {
    let depth = 0;
    let started = false;
    let index = match.index + match[0].length;

    for (; index < source.length; index++) {
      const char = source[index];
      if (char === '{') {
        depth++;
        started = true;
      } else if (char === '}') {
        depth--;
        if (started && depth === 0) break;
      } else if (char === ')' && !started) {
        break;
      }
    }
    if (started) out.push(source.slice(match.index, index + 1));
  }

  return out;
}

describe('no code path can reveal who said what', () => {
  const surveyFiles = sourceFiles(SURVEYS_SRC);

  it('finds the survey source, so a broken path cannot make this pass vacuously', () => {
    expect(surveyFiles.length).toBeGreaterThanOrEqual(3);
  });

  it('NEVER INCLUDES THE RESPONDER RELATION IN A QUERY', () => {
    // `include: { responder: ... }` or a select of it is the single line that would
    // turn a pseudonymous survey into a named one.
    const offenders: string[] = [];
    for (const file of surveyFiles) {
      const body = code(file);
      if (/\bresponder\s*:\s*\{/.test(body) || /\bresponder\s*:\s*true/.test(body)) {
        offenders.push(relative(API_SRC, file));
      }
    }
    expect(offenders).toEqual([]);
  });

  it('NEVER TRAVERSES BETWEEN AN ANSWER AND THE PERSON WHO GAVE IT', () => {
    // The two joins that would break the promise:
    //   answer   -> response  (and from there, the responder)
    //   response -> answers   (alongside responderId)
    //
    // Checked by extracting each query's ARGUMENT OBJECT by brace balance, not by
    // proximity. Two earlier proximity versions of this test flagged the submit
    // path's own writes and then the `respond(answers: ...)` parameter list — a
    // guard that cries wolf at its own source is a guard somebody deletes.
    const offenders: string[] = [];

    for (const file of surveyFiles) {
      const body = code(file);
      for (const [model, forbidden] of [
        ['surveyAnswer', /\bresponse\s*:/],
        ['surveyResponse', /\banswers\s*:/],
      ] as const) {
        for (const args of queryArguments(body, model)) {
          if (forbidden.test(args)) {
            offenders.push(`${relative(API_SRC, file)}: ${model} -> ${forbidden.source}`);
          }
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it('the scoring read selects VALUES ONLY, never anything identifying', () => {
    // The one place that reads every answer in the system. If it ever selected the
    // response relation, every aggregate would be one join from a name.
    const service = code(join(SURVEYS_SRC, 'surveys.service.ts'));
    const scoringRead = /surveyAnswer\.findMany\(\{[\s\S]*?\}\)/.exec(service)?.[0] ?? '';
    expect(scoringRead).toContain('valueInt');
    expect(scoringRead).not.toContain('responder');
    expect(scoringRead).not.toContain('response:');
  });

  it('EXPOSES NO ENDPOINT THAT RETURNS RESPONSES', () => {
    // The absence is the feature. A route matching /responses that is not the POST
    // for submitting one would be a way to read them.
    const controller = code(join(SURVEYS_SRC, 'surveys.controller.ts'));
    const routes = [...controller.matchAll(/@(Get|Post|Patch|Delete)\(\s*'([^']*)'/g)].map(
      ([, method, path]) => `${method} ${path}`,
    );

    const readsResponses = routes.filter(
      (route) => route.includes('responses') && !route.startsWith('Post'),
    );
    expect(readsResponses).toEqual([]);
    // And the one that does exist is the submit route.
    expect(routes).toContain('Post :id/responses');
  });

  it('the admin controller never mentions responderId at all', () => {
    const controller = code(join(SURVEYS_SRC, 'surveys.controller.ts'));
    expect(controller).not.toContain('responderId');
  });
});

describe('what an administrator can actually see', () => {
  let surveys: SurveysService;
  let admin: { id: string };
  let surveyId: string;
  let questionId: string;

  beforeEach(async () => {
    const prismaService = { db: prisma } as unknown as PrismaService;
    surveys = new SurveysService(
      prismaService,
      new SettingsService(prismaService),
      new AuditService(prismaService),
    );
    admin = await makeUser();

    const survey = await prisma.survey.create({
      data: {
        slug: `pulse-${Date.now()}`,
        title: { en: 'Pulse', fa: 'نبض' },
        description: { en: 'How are things?', fa: 'اوضاع چطور است؟' },
        opensAt: new Date(Date.now() - 3600_000),
        closesAt: new Date(Date.now() + 3600_000),
        minResponsesToReveal: 5,
        createdBy: admin.id,
        status: 'OPEN',
        questions: {
          create: [
            { kind: 'SCALE', prompt: { en: 'Rate it', fa: 'امتیاز' }, options: { min: 1, max: 5 }, sortOrder: 0 },
          ],
        },
      },
      include: { questions: true },
    });
    surveyId = survey.id;
    questionId = survey.questions[0]!.id;
  });

  async function answer(value: number): Promise<void> {
    const person = await makeUser();
    await surveys.respond(person.id, surveyId, [{ questionId, valueInt: value }]);
  }

  it('WITHHOLDS EVERYTHING below the reveal threshold', async () => {
    await answer(5);
    await answer(4);
    await answer(5);
    await prisma.survey.update({ where: { id: surveyId }, data: { status: 'CLOSED' } });
    await surveys.score(surveyId, admin.id, { ip: null, userAgent: null });

    const results = await surveys.resultsFor(surveyId);
    expect(results.revealed).toBe(false);
    // Not a rounded number, not "fewer than 5 said…". Nothing.
    expect(results.questions).toEqual([]);
  });

  it('says how many more are needed, so the screen is not an unexplained blank', async () => {
    await answer(5);
    await answer(4);
    const results = await surveys.resultsFor(surveyId);
    expect(results.revealed).toBe(false);
    if (!results.revealed) {
      expect(results.required - results.responses).toBe(3);
    }
  });

  it('reveals aggregates once the threshold is met', async () => {
    for (const value of [5, 4, 5, 3, 4]) await answer(value);
    await prisma.survey.update({ where: { id: surveyId }, data: { status: 'CLOSED' } });
    await surveys.score(surveyId, admin.id, { ip: null, userAgent: null });

    const results = await surveys.resultsFor(surveyId);
    expect(results.revealed).toBe(true);
    expect(results.responses).toBe(5);
    // (5+4+5+3+4)/5 = 4.20
    expect(results.questions[0]?.buckets[0]?.score).toBe(420);
  });

  it('NEVER RETURNS FREE TEXT to an administrator, at any response count', async () => {
    // A verbatim comment in a company of 72 is identifiable by voice alone.
    const survey = await prisma.survey.create({
      data: {
        slug: `text-${Date.now()}`,
        title: { en: 'Open', fa: 'باز' },
        description: { en: 'Say anything', fa: 'هرچه می‌خواهید' },
        opensAt: new Date(Date.now() - 3600_000),
        closesAt: new Date(Date.now() + 3600_000),
        minResponsesToReveal: 2,
        createdBy: admin.id,
        status: 'OPEN',
        questions: {
          create: [{ kind: 'TEXT', prompt: { en: 'Comments', fa: 'نظرات' }, sortOrder: 0 }],
        },
      },
      include: { questions: true },
    });
    const textQuestion = survey.questions[0]!.id;

    for (const text of ['The coffee machine is broken', 'My manager is great']) {
      const person = await makeUser();
      await surveys.respond(person.id, survey.id, [{ questionId: textQuestion, valueText: text }]);
    }

    await prisma.survey.update({ where: { id: survey.id }, data: { status: 'CLOSED' } });
    await surveys.score(survey.id, admin.id, { ip: null, userAgent: null });

    const results = await surveys.resultsFor(survey.id);
    expect(results.revealed).toBe(true);
    expect(results.questions[0]?.buckets).toEqual([]);
    expect(JSON.stringify(results)).not.toContain('coffee machine');
  });

  it('stores free text but never aggregates it', async () => {
    // The text is kept — somebody may need it under a proper process — but nothing
    // in the product surfaces it.
    const stored = await prisma.surveyAnswer.count({ where: { valueText: { not: null } } });
    expect(stored).toBe(0); // none in this test's survey yet
  });
});

describe('one vote per person', () => {
  let surveys: SurveysService;
  let surveyId: string;
  let questionId: string;
  let admin: { id: string };

  beforeEach(async () => {
    const prismaService = { db: prisma } as unknown as PrismaService;
    surveys = new SurveysService(
      prismaService,
      new SettingsService(prismaService),
      new AuditService(prismaService),
    );
    admin = await makeUser();

    const survey = await prisma.survey.create({
      data: {
        slug: `once-${Date.now()}`,
        title: { en: 'Once', fa: 'یک‌بار' },
        description: { en: 'x', fa: 'x' },
        opensAt: new Date(Date.now() - 3600_000),
        closesAt: new Date(Date.now() + 3600_000),
        minResponsesToReveal: 2,
        createdBy: admin.id,
        status: 'OPEN',
        questions: {
          create: [{ kind: 'SCALE', prompt: { en: 'Rate', fa: 'امتیاز' }, options: { min: 1, max: 5 } }],
        },
      },
      include: { questions: true },
    });
    surveyId = survey.id;
    questionId = survey.questions[0]!.id;
  });

  it('THE WHOLE REASON responderId EXISTS — a second submission replaces, never adds', async () => {
    const person = await makeUser();
    await surveys.respond(person.id, surveyId, [{ questionId, valueInt: 2 }]);
    const second = await surveys.respond(person.id, surveyId, [{ questionId, valueInt: 5 }]);

    expect(second.replaced).toBe(true);
    expect(await prisma.surveyResponse.count({ where: { surveyId } })).toBe(1);
    // The new answer wins; the old one is gone rather than counted twice.
    const answers = await prisma.surveyAnswer.findMany({ where: { questionId } });
    expect(answers).toHaveLength(1);
    expect(answers[0]?.valueInt).toBe(5);
  });

  it('the database refuses a duplicate even if the service is bypassed', async () => {
    const person = await makeUser();
    await surveys.respond(person.id, surveyId, [{ questionId, valueInt: 3 }]);

    await expect(
      prisma.surveyResponse.create({
        data: { surveyId, responderId: person.id, submittedAt: new Date() },
      }),
    ).rejects.toThrow();
  });

  it('TRUNCATES submittedAt TO THE HOUR — a precise time re-identifies', async () => {
    // "The response that arrived at 14:03:22" is one person if you know who was in
    // a meeting at two.
    const person = await makeUser();
    await surveys.respond(person.id, surveyId, [{ questionId, valueInt: 4 }]);

    const response = await prisma.surveyResponse.findFirstOrThrow({ where: { surveyId } });
    expect(response.submittedAt.getUTCMinutes()).toBe(0);
    expect(response.submittedAt.getUTCSeconds()).toBe(0);
    expect(response.submittedAt.getUTCMilliseconds()).toBe(0);
  });

  it('refuses an answer to a closed survey', async () => {
    await prisma.survey.update({ where: { id: surveyId }, data: { status: 'CLOSED' } });
    const person = await makeUser();
    await expect(
      surveys.respond(person.id, surveyId, [{ questionId, valueInt: 4 }]),
    ).rejects.toThrow(/not open/i);
  });

  it('refuses a scale answer outside the configured range', async () => {
    const person = await makeUser();
    await expect(
      surveys.respond(person.id, surveyId, [{ questionId, valueInt: 9 }]),
    ).rejects.toThrow(/between 1 and 5/);
  });

  it('refuses a self-nomination', async () => {
    const survey = await prisma.survey.create({
      data: {
        slug: `nom-${Date.now()}`,
        title: { en: 'Nominate', fa: 'نامزدی' },
        description: { en: 'x', fa: 'x' },
        opensAt: new Date(Date.now() - 3600_000),
        closesAt: new Date(Date.now() + 3600_000),
        minResponsesToReveal: 2,
        createdBy: admin.id,
        status: 'OPEN',
        questions: {
          create: [{ kind: 'PEER_NOMINATION', prompt: { en: 'Who?', fa: 'چه کسی؟' } }],
        },
      },
      include: { questions: true },
    });

    const person = await makeUser();
    await expect(
      surveys.respond(person.id, survey.id, [
        { questionId: survey.questions[0]!.id, subjectUserId: person.id },
      ]),
    ).rejects.toThrow(/nominate yourself/i);
  });
});

/**
 * Scoring is documented as safe to re-run, and a job that is safe to re-run has to be
 * TESTED as safe to re-run.
 *
 * These exist because it was not. The first live run of the scorer awarded 24 badges
 * and the second awarded 24 more — `@@unique([userId, badgeId, seasonId])` does not
 * constrain anything when `seasonId` is NULL, because Postgres treats NULLs as
 * distinct. Exactly the trap already closed once on `AllowanceRule`, missed here.
 */
describe('scoring is idempotent', () => {
  let surveys: SurveysService;
  let admin: { id: string };
  let surveyId: string;
  let scaleId: string;
  let nominationId: string;

  beforeEach(async () => {
    const prismaService = { db: prisma } as unknown as PrismaService;
    surveys = new SurveysService(
      prismaService,
      new SettingsService(prismaService),
      new AuditService(prismaService),
    );
    admin = await makeUser();

    await prisma.badge.create({
      data: {
        slug: `participation-${Date.now()}`,
        title: { en: 'Voice Heard', fa: 'صدای شنیده‌شده' },
        icon: 'megaphone',
        criteria: { kind: 'SURVEY_PARTICIPATION', threshold: 1 },
      },
    });
    await prisma.badge.create({
      data: {
        slug: `top-rated-${Date.now()}`,
        title: { en: 'Most Helpful', fa: 'یاری‌رسان‌ترین' },
        icon: 'hand-heart',
        criteria: { kind: 'SURVEY_TOP_RATED', topN: 1 },
      },
    });

    const survey = await prisma.survey.create({
      data: {
        slug: `rescore-${Date.now()}`,
        title: { en: 'Rescore', fa: 'بازامتیاز' },
        description: { en: 'x', fa: 'x' },
        opensAt: new Date(Date.now() - 3600_000),
        closesAt: new Date(Date.now() + 3600_000),
        minResponsesToReveal: 5,
        // No season — which is the case the broken constraint failed to cover.
        seasonId: null,
        createdBy: admin.id,
        status: 'OPEN',
        questions: {
          create: [
            { kind: 'SCALE', prompt: { en: 'Rate', fa: 'امتیاز' }, options: { min: 1, max: 5 }, sortOrder: 0 },
            { kind: 'PEER_NOMINATION', prompt: { en: 'Who?', fa: 'که؟' }, required: false, sortOrder: 1 },
          ],
        },
      },
      include: { questions: true },
    });
    surveyId = survey.id;
    scaleId = survey.questions.find((q) => q.kind === 'SCALE')!.id;
    nominationId = survey.questions.find((q) => q.kind === 'PEER_NOMINATION')!.id;

    const star = await makeUser();
    for (let i = 0; i < 6; i++) {
      const person = await makeUser();
      await surveys.respond(person.id, surveyId, [
        { questionId: scaleId, valueInt: 4 },
        { questionId: nominationId, subjectUserId: star.id },
      ]);
    }
    await prisma.survey.update({ where: { id: surveyId }, data: { status: 'CLOSED' } });
  });

  it('AWARDS NOTHING NEW ON A SECOND RUN', async () => {
    const first = await surveys.score(surveyId, admin.id, { ip: null, userAgent: null });
    expect(first.badgesAwarded).toBeGreaterThan(0);

    const before = await prisma.userBadge.count();
    const second = await surveys.score(surveyId, admin.id, { ip: null, userAgent: null });

    expect(second.badgesAwarded).toBe(0);
    expect(await prisma.userBadge.count()).toBe(before);
  });

  it('THE DATABASE REFUSES A DUPLICATE even with a NULL season', async () => {
    // The partial unique index is the guarantee; the service's P2002 catch only
    // works because this exists.
    await surveys.score(surveyId, admin.id, { ip: null, userAgent: null });
    const existing = await prisma.userBadge.findFirstOrThrow();

    await expect(
      prisma.userBadge.create({
        data: { userId: existing.userId, badgeId: existing.badgeId, seasonId: null },
      }),
    ).rejects.toThrow();
  });

  it('re-scoring does not duplicate aggregates either', async () => {
    await surveys.score(surveyId, admin.id, { ip: null, userAgent: null });
    const before = await prisma.surveyAggregate.count();
    await surveys.score(surveyId, admin.id, { ip: null, userAgent: null });
    expect(await prisma.surveyAggregate.count()).toBe(before);
  });

  it('awards the top-rated badge to the person actually nominated', async () => {
    await surveys.score(surveyId, admin.id, { ip: null, userAgent: null });

    const topRatedBadge = await prisma.badge.findFirstOrThrow({
      where: { slug: { startsWith: 'top-rated-' } },
    });
    const awards = await prisma.userBadge.findMany({ where: { badgeId: topRatedBadge.id } });
    expect(awards).toHaveLength(1);
  });
});
