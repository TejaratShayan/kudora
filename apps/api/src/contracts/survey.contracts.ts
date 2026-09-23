/**
 * Survey contracts (feature 9).
 *
 * The notable absence: there is no DTO here for reading a response. Not because one
 * was forgotten — because the endpoint it would serve must not exist. See ADR-0005.
 */
import { z } from 'zod';

import { createZodDto } from '../common/validation/zod-dto.js';

const i18nText = z
  .object({ en: z.string().trim().min(1).max(200), fa: z.string().trim().min(1).max(200) })
  .strict();

const i18nBody = z
  .object({ en: z.string().trim().min(1).max(2000), fa: z.string().trim().min(1).max(2000) })
  .strict();

export const surveyQuestionTypeSchema = z.enum([
  'SCALE',
  'SINGLE_CHOICE',
  'MULTI_CHOICE',
  'TEXT',
  'PEER_NOMINATION',
]);

export const surveyStatusSchema = z.enum(['DRAFT', 'OPEN', 'CLOSED', 'SCORED']);

const questionSchema = z
  .object({
    /**
     * Only on an edit, and only meaningful once people have answered: it is how
     * a reworded question is matched to the one they answered. On a survey
     * nobody has answered yet the questions are replaced wholesale and this is
     * ignored.
     */
    id: z.uuid().optional(),
    kind: surveyQuestionTypeSchema,
    prompt: i18nText,
    /** SCALE: { min, max, minLabel, maxLabel }. Choice kinds: an options array. */
    options: z.record(z.string(), z.unknown()).nullable().default(null),
    required: z.boolean().default(true),
    sortOrder: z.number().int().min(0).max(200).default(0),
  })
  .strict();

export const createSurveySchema = z
  .object({
    slug: z
      .string()
      .trim()
      .min(2)
      .max(60)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Lowercase letters, digits and single hyphens'),
    title: i18nText,
    description: i18nBody,
    cadence: z.enum(['ONE_OFF', 'MONTHLY', 'QUARTERLY', 'ANNUAL']).default('ONE_OFF'),
    opensAt: z.coerce.date(),
    closesAt: z.coerce.date(),
    audience: z
      .object({
        departmentIds: z.array(z.uuid()).max(50).default([]),
        roles: z.array(z.string()).max(10).default([]),
      })
      .strict()
      .default({ departmentIds: [], roles: [] }),
    /**
     * The k-anonymity floor for THIS survey, snapshotted at creation.
     *
     * Minimum 2, matching the CHECK constraint: a floor of 1 is a single response
     * wearing a percentage. Snapshotting means lowering the company default later
     * cannot retroactively reveal a survey that was promised a higher floor.
     */
    minResponsesToReveal: z.number().int().min(2).max(1000).default(5),
    seasonId: z.uuid().nullable().default(null),
    questions: z.array(questionSchema).min(1).max(50),
  })
  .strict()
  .refine((v) => v.closesAt > v.opensAt, {
    path: ['closesAt'],
    message: 'A survey cannot close before it opens',
  });

export class CreateSurveyDto extends createZodDto('CreateSurvey', createSurveySchema) {}

/**
 * An edit sends the whole survey, like a create. What it is allowed to CHANGE
 * depends on whether anybody has answered — see `SurveysService.update`.
 */
export const updateSurveySchema = createSurveySchema;
export class UpdateSurveyDto extends createZodDto('UpdateSurvey', updateSurveySchema) {}

export const setSurveyStatusSchema = z
  .object({ status: z.enum(['DRAFT', 'OPEN', 'CLOSED']) })
  .strict();

export class SetSurveyStatusDto extends createZodDto('SetSurveyStatus', setSurveyStatusSchema) {}

/**
 * One person's answers.
 *
 * Note there is no `responderId` field: it comes from the authenticated principal
 * and can never be supplied by a client. Answering on somebody else's behalf is not
 * a capability this API has.
 */
export const submitResponseSchema = z
  .object({
    answers: z
      .array(
        z
          .object({
            questionId: z.uuid(),
            valueInt: z.number().int().min(0).max(100).nullable().default(null),
            valueText: z.string().trim().max(2000).nullable().default(null),
            subjectUserId: z.uuid().nullable().default(null),
          })
          .strict(),
      )
      .min(1)
      .max(50),
  })
  .strict();

export class SubmitResponseDto extends createZodDto('SubmitResponse', submitResponseSchema) {}
