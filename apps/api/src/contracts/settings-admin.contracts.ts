/**
 * Contracts for the settings, allowance and label admin surface (feature 3).
 *
 * The theme here is that an admin form is an untrusted client like any other. Every
 * one of these payloads either changes how coins are created and moved, or changes
 * what the composer will accept — so nothing is taken on shape alone. Setting VALUES
 * in particular are validated by the registry, not here: this file only proves the
 * envelope is an object of known keys, and `validateSettingsPatch` decides whether
 * `recognition.maxAmount = 400000` is a number the product can survive.
 */
import { z } from 'zod';

import { createZodDto } from '../common/validation/zod-dto.js';
import { roleSchema } from './auth.contracts.js';

// ── settings ────────────────────────────────────────────────────────────────

/**
 * A patch of `{ key: value }`.
 *
 * Values are `unknown` on purpose — a setting is genuinely an int, a boolean, a
 * ratio or a nested object depending on the key, and the per-key schema in
 * `settings-registry.ts` is the only thing that knows which. Zod cannot express
 * "depends on the sibling key" without duplicating the registry here, and two
 * declarations of the same rule is precisely the drift this codebase avoids.
 *
 * The cap on key count is not about load; it is so a malformed client cannot write
 * ten thousand rows into a table that is read on every coin movement.
 */
export const updateSettingsSchema = z
  .object({
    updates: z
      .record(z.string().min(1).max(120), z.unknown())
      .refine((u) => Object.keys(u).length > 0, { message: 'Nothing to update' })
      .refine((u) => Object.keys(u).length <= 50, { message: 'Too many settings in one request' }),
  })
  .strict();

export class UpdateSettingsDto extends createZodDto('UpdateSettings', updateSettingsSchema) {}

// ── allowance rules ─────────────────────────────────────────────────────────

/**
 * A rule must name a department, a role, or both.
 *
 * A rule naming neither would be a second company default competing with the
 * `allowance.monthlyAmount` setting, and the resolver deliberately ignores it — so
 * accepting one would mean saving a form that provably does nothing.
 */
const allowanceRuleBody = z.object({
  departmentId: z.uuid().nullable().default(null),
  role: roleSchema.nullable().default(null),
  /** 0 is allowed: it is how you stop a group giving without deactivating anyone. */
  amount: z.number().int().min(0).max(100_000),
  isActive: z.boolean().default(true),
});

export const createAllowanceRuleSchema = allowanceRuleBody
  .strict()
  .refine((r) => r.departmentId !== null || r.role !== null, {
    message: 'A rule must name a department, a role, or both — otherwise it never matches',
  });

export class CreateAllowanceRuleDto extends createZodDto(
  'CreateAllowanceRule',
  createAllowanceRuleSchema,
) {}

export const updateAllowanceRuleSchema = z
  .object({
    amount: z.number().int().min(0).max(100_000).optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((r) => r.amount !== undefined || r.isActive !== undefined, {
    message: 'Nothing to update',
  });

export class UpdateAllowanceRuleDto extends createZodDto(
  'UpdateAllowanceRule',
  updateAllowanceRuleSchema,
) {}

/**
 * The department and role are NOT editable after creation.
 *
 * Changing who a rule applies to is not an edit, it is a different rule — and doing
 * it in place makes the audit trail lie, because `before`/`after` on one row would
 * be the only record that a whole group's allowance silently moved. Delete and
 * recreate instead; both are audited.
 */

// ── per-user override ───────────────────────────────────────────────────────

export const setAllowanceOverrideSchema = z
  .object({
    userId: z.uuid(),
    amount: z.number().int().min(0).max(100_000),
    /**
     * Mandatory and substantial, matching the CHECK constraint on the column.
     * An exception without a reason is indistinguishable from a mistake.
     */
    reason: z.string().trim().min(10).max(500),
  })
  .strict();

export class SetAllowanceOverrideDto extends createZodDto(
  'SetAllowanceOverride',
  setAllowanceOverrideSchema,
) {}

// ── labels (tags) ───────────────────────────────────────────────────────────

/** Both languages, always. A label with a missing translation renders as a blank
 *  chip in the other locale, which looks like a bug and is one. */
const i18nText = z
  .object({
    en: z.string().trim().min(1).max(60),
    fa: z.string().trim().min(1).max(60),
  })
  .strict();

const i18nTextOptional = z
  .object({
    en: z.string().trim().max(300),
    fa: z.string().trim().max(300),
  })
  .strict();

/** Lowercase kebab. Used in URLs and analytics, never as a behaviour switch. */
const slug = z
  .string()
  .trim()
  .min(2)
  .max(60)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Lowercase letters, digits and single hyphens');

const hexColour = z
  .string()
  .trim()
  .regex(/^#[0-9A-Fa-f]{6}$/, 'A six-digit hex colour like #F5A524');

/**
 * Basis points, mirroring the CHECK constraint added with this migration.
 * 10000 = ×1.00. Below that would mean a label that costs the receiver, which is
 * not a product we have; above ×3.00 the company pool funds more than the sender.
 */
const multiplierBps = z.number().int().min(10_000).max(30_000);

export const createTagSchema = z
  .object({
    slug,
    label: i18nText,
    description: i18nTextOptional.nullable().default(null),
    icon: z.string().trim().min(1).max(60),
    color: hexColour,
    multiplierBps: multiplierBps.default(10_000),
    /** Advisory. Pre-fills the composer; never read on the send path. */
    suggestedAmount: z.number().int().positive().max(10_000).nullable().default(null),
    isActive: z.boolean().default(true),
    sortOrder: z.number().int().min(0).max(1_000).default(0),
  })
  .strict();

export class CreateTagDto extends createZodDto('CreateTag', createTagSchema) {}

/**
 * The slug is absent on purpose: it is referenced by saved filters and analytics,
 * and renaming it in place silently breaks both. Everything else is editable,
 * including `multiplierBps` — a label's weight is exactly the thing this feature
 * exists to let an admin tune.
 */
export const updateTagSchema = z
  .object({
    label: i18nText.optional(),
    description: i18nTextOptional.nullable().optional(),
    icon: z.string().trim().min(1).max(60).optional(),
    color: hexColour.optional(),
    multiplierBps: multiplierBps.optional(),
    suggestedAmount: z.number().int().positive().max(10_000).nullable().optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(1_000).optional(),
  })
  .strict()
  .refine((t) => Object.keys(t).length > 0, { message: 'Nothing to update' });

export class UpdateTagDto extends createZodDto('UpdateTag', updateTagSchema) {}
