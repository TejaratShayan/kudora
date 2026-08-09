/**
 * Reward contracts (feature 5).
 *
 * The catalogue is the second-most dangerous admin surface after settings: a reward
 * is a promise about what a balance can buy, and every field here is one an employee
 * will plan around. So the same three properties hold as in the settings registry —
 * writes are validated, cross-field rules are checked against the state that would
 * result, and nothing is retroactive.
 *
 * ON RETROACTIVITY, specifically: `Redemption.cost` is snapshotted at request time.
 * Raising a price never re-prices a request already in the queue, and lowering one
 * never refunds the difference. That is enforced by the redemption path, not here,
 * but it is the reason this file can afford to let an admin change `cost` at all.
 */
import { z } from 'zod';

import { createZodDto } from '../common/validation/zod-dto.js';
import { fulfillmentTypeSchema } from './vendor.contracts.js';

const i18nText = z
  .object({
    en: z.string().trim().min(1).max(120),
    fa: z.string().trim().min(1).max(120),
  })
  .strict();

const i18nBody = z
  .object({
    en: z.string().trim().min(1).max(1_000),
    fa: z.string().trim().min(1).max(1_000),
  })
  .strict();

const slug = z
  .string()
  .trim()
  .min(2)
  .max(60)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Lowercase letters, digits and single hyphens');

export const rewardCategorySchema = z.enum([
  'PHYSICAL',
  'EXPERIENCE',
  'MONETARY',
  'CHARITY',
  'CAFE',
  'CUSTOM',
]);

/** Rendered as an image, so the scheme is constrained. Same reasoning as Vendor. */
const httpUrl = z
  .string()
  .trim()
  .max(500)
  .refine((v) => /^https?:\/\//i.test(v), { message: 'Must be an http(s) URL' });

const rewardFields = {
  title: i18nText,
  description: i18nBody,
  imageUrl: httpUrl.nullable().default(null),
  /** Whole Kudos. Zero would be redeemable without limit and posts a zero-delta entry. */
  cost: z.number().int().positive().max(1_000_000),
  category: rewardCategorySchema,
  /** Null is unlimited. Zero is a real state — sold out, still listed. */
  stock: z.number().int().min(0).max(1_000_000).nullable().default(null),
  lowStockAt: z.number().int().min(0).max(1_000_000).nullable().default(null),
  isActive: z.boolean().default(true),
  requiresApproval: z.boolean().default(true),
  fulfillmentType: fulfillmentTypeSchema.default('MANUAL'),
  /** Null is unlimited. Zero is not expressible on purpose — it would read both ways. */
  dailyLimitPerUser: z.number().int().positive().max(100).nullable().default(null),
  voucherTtlMinutes: z.number().int().positive().max(1_440).nullable().default(null),
  /**
   * Empty means everybody. A non-empty list is a RESTRICTION, which is the opposite
   * of how an empty array usually reads — hence the explicit default and the note.
   */
  visibleToDepartmentIds: z.array(z.uuid()).max(50).default([]),
  termsText: i18nBody.nullable().default(null),
  etaDays: z.number().int().min(0).max(365).nullable().default(null),
  sortOrder: z.number().int().min(0).max(1_000).default(0),
  vendorId: z.uuid().nullable().default(null),
};

/**
 * The rule the database also enforces, stated here so the admin gets a sentence
 * rather than a constraint-violation 500.
 *
 * An instant voucher is issued at request time — approval would arrive after the
 * coffee was drunk, and a voucher with no lifetime can never expire, which is what
 * the refund sweep keys off.
 */
interface CoherenceCandidate {
  fulfillmentType?: string | undefined;
  requiresApproval?: boolean | undefined;
  voucherTtlMinutes?: number | null | undefined;
}

function assertCoherent(value: CoherenceCandidate, ctx: z.RefinementCtx): void {
  if (value.fulfillmentType !== 'INSTANT_VOUCHER') return;

  if (value.requiresApproval === true) {
    ctx.addIssue({
      code: 'custom',
      path: ['requiresApproval'],
      message: 'An instant voucher cannot need approval — the code is issued straight away',
    });
  }
  if (value.voucherTtlMinutes === null || value.voucherTtlMinutes === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['voucherTtlMinutes'],
      message: 'An instant voucher needs a lifetime, or it can never expire or be refunded',
    });
  }
}

export const createRewardSchema = z
  .object({ slug, ...rewardFields })
  .strict()
  .superRefine(assertCoherent);

export class CreateRewardDto extends createZodDto('CreateReward', createRewardSchema) {}

/**
 * The slug is fixed after creation — it appears in deep links (`/rewards/espresso`)
 * and is the seed's upsert key.
 *
 * Note the coherence check cannot run fully here: a PATCH that sets only
 * `requiresApproval: true` does not know the reward's `fulfillmentType`. The service
 * re-checks against the MERGED row, and the database CHECK is the backstop. This
 * catches the case where both fields are in the same request, which is the common one.
 */
export const updateRewardSchema = z
  .object({
    title: i18nText.optional(),
    description: i18nBody.optional(),
    imageUrl: httpUrl.nullable().optional(),
    cost: z.number().int().positive().max(1_000_000).optional(),
    category: rewardCategorySchema.optional(),
    stock: z.number().int().min(0).max(1_000_000).nullable().optional(),
    lowStockAt: z.number().int().min(0).max(1_000_000).nullable().optional(),
    isActive: z.boolean().optional(),
    requiresApproval: z.boolean().optional(),
    fulfillmentType: fulfillmentTypeSchema.optional(),
    dailyLimitPerUser: z.number().int().positive().max(100).nullable().optional(),
    voucherTtlMinutes: z.number().int().positive().max(1_440).nullable().optional(),
    visibleToDepartmentIds: z.array(z.uuid()).max(50).optional(),
    termsText: i18nBody.nullable().optional(),
    etaDays: z.number().int().min(0).max(365).nullable().optional(),
    sortOrder: z.number().int().min(0).max(1_000).optional(),
    vendorId: z.uuid().nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' })
  .superRefine(assertCoherent);

export class UpdateRewardDto extends createZodDto('UpdateReward', updateRewardSchema) {}

/**
 * Stock is adjusted by a DELTA, not set to a value.
 *
 * "Set stock to 12" is a lost-update waiting to happen: two admins each looking at a
 * screen that said 15, each typing 12, and one of the two corrections silently
 * vanishing. A delta commutes, so both land.
 */
export const adjustStockSchema = z
  .object({
    delta: z.number().int().refine((n) => n !== 0, { message: 'Nothing to adjust' }),
    reason: z.string().trim().min(3).max(200),
  })
  .strict();

export class AdjustStockDto extends createZodDto('AdjustStock', adjustStockSchema) {}
