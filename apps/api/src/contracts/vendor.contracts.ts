/**
 * Vendor contracts (feature 1).
 *
 * The one thing worth reading twice is what is NOT here: nothing in this file, and
 * nothing downstream of it, lets a slug decide behaviour. `slug` is a handle for a
 * URL and a stable key for the seed. How a reward is fulfilled comes from
 * `category` and `fulfillmentType` on the reward itself, which is what makes a
 * second café or an external supplier configuration rather than a deploy.
 * `test/rewards/no-slug-behaviour.test.ts` enforces it.
 */
import { z } from 'zod';

import { createZodDto } from '../common/validation/zod-dto.js';

/** Both languages, always — a half-translated vendor is a blank filter chip. */
const i18nName = z
  .object({
    en: z.string().trim().min(1).max(80),
    fa: z.string().trim().min(1).max(80),
  })
  .strict();

const i18nDescription = z
  .object({
    en: z.string().trim().max(500),
    fa: z.string().trim().max(500),
  })
  .strict();

const slug = z
  .string()
  .trim()
  .min(2)
  .max(60)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Lowercase letters, digits and single hyphens');

export const fulfillmentTypeSchema = z.enum([
  'MANUAL',
  'DIGITAL_CODE',
  'EXTERNAL',
  'PAYROLL',
  'INSTANT_VOUCHER',
]);

/**
 * A URL we will render as an image, so the scheme is constrained.
 *
 * `javascript:` and `data:` are the two that matter: the first is an XSS vector if
 * the value ever reaches an anchor, and the second lets an admin store a megabyte of
 * base64 in a column every storefront read returns.
 */
const httpUrl = z
  .string()
  .trim()
  .max(500)
  .refine((v) => /^https?:\/\//i.test(v), { message: 'Must be an http(s) URL' });

const vendorBody = {
  name: i18nName,
  description: i18nDescription.nullable().default(null),
  logoUrl: httpUrl.nullable().default(null),
  contactEmail: z.email().max(200).nullable().default(null),
  contactPhone: z.string().trim().max(40).nullable().default(null),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(1_000).default(0),

  /**
   * Template values for the reward form. Copied onto a reward at creation and never
   * read again — a vendor that could change how an existing reward is fulfilled
   * would silently rewrite the terms of requests already in the queue.
   */
  defaultFulfillmentType: fulfillmentTypeSchema.nullable().default(null),
  defaultRequiresApproval: z.boolean().nullable().default(null),
  defaultVoucherTtlMinutes: z.number().int().positive().max(1_440).nullable().default(null),
};

export const createVendorSchema = z.object({ slug, ...vendorBody }).strict();

export class CreateVendorDto extends createZodDto('CreateVendor', createVendorSchema) {}

/**
 * The slug is absent on purpose: it appears in deep links and in the seed's upsert
 * key, and renaming it in place breaks both silently.
 */
export const updateVendorSchema = z
  .object({
    name: i18nName.optional(),
    description: i18nDescription.nullable().optional(),
    logoUrl: httpUrl.nullable().optional(),
    contactEmail: z.email().max(200).nullable().optional(),
    contactPhone: z.string().trim().max(40).nullable().optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(1_000).optional(),
    defaultFulfillmentType: fulfillmentTypeSchema.nullable().optional(),
    defaultRequiresApproval: z.boolean().nullable().optional(),
    defaultVoucherTtlMinutes: z.number().int().positive().max(1_440).nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' });

export class UpdateVendorDto extends createZodDto('UpdateVendor', updateVendorSchema) {}

/**
 * Re-attributing rewards to a vendor, or away from one.
 *
 * A separate endpoint rather than a field on the reward form, because moving a
 * batch of rewards between suppliers is its own action with its own audit entry —
 * and doing it one reward at a time is how half a catalogue ends up half-moved.
 */
export const assignRewardsSchema = z
  .object({
    rewardIds: z.array(z.uuid()).min(1).max(200),
    /** Null detaches them, leaving the rewards intact and unattributed. */
    vendorId: z.uuid().nullable(),
  })
  .strict();

export class AssignRewardsDto extends createZodDto('AssignRewards', assignRewardsSchema) {}
