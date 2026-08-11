/**
 * Supplier settlement contracts.
 *
 * The amounts here become bank transfers, so the validation is deliberately
 * stricter than elsewhere: whole coins only, a Sheba number that passes its own
 * checksum, and a payment reference that is required rather than optional. Each of
 * those is a mistake that is cheap to prevent here and expensive to discover on a
 * bank statement.
 */
import { isValidSheba, normaliseSheba } from '@kudora/shared';
import { z } from 'zod';

import { createZodDto } from '../common/validation/zod-dto.js';

/**
 * Iranian Sheba, normalised then checksum-verified.
 *
 * The checksum is the point. A transposed digit passes every length and shape
 * check ever written, and the money arrives in a real account belonging to
 * somebody else — from which it does not come back.
 */
export const shebaSchema = z
  .string()
  .trim()
  .transform(normaliseSheba)
  .refine(isValidSheba, { message: 'Not a valid Sheba number — the check digits do not match' });

export const requestPayoutSchema = z
  .object({
    /** Whole Kudos. The rate and the resulting Toman are computed and frozen server-side. */
    coins: z.number().int().positive().max(10_000_000),
  })
  .strict();

export class RequestPayoutDto extends createZodDto('RequestPayout', requestPayoutSchema) {}

export const decidePayoutSchema = z
  .object({
    note: z.string().trim().max(500).nullable().default(null),
  })
  .strict();

export class DecidePayoutDto extends createZodDto('DecidePayout', decidePayoutSchema) {}

/**
 * A rejection has to say why. The café reads this, and "no" without a reason is
 * how a supplier relationship becomes a phone call.
 */
export const rejectPayoutSchema = z
  .object({
    reason: z.string().trim().min(3).max(500),
  })
  .strict();

export class RejectPayoutDto extends createZodDto('RejectPayout', rejectPayoutSchema) {}

/**
 * Recording the transfer. The reference is REQUIRED: this is the only step that is
 * irreversible, and a payment nobody can match to a statement line is a payment
 * nobody can prove was made.
 */
export const markPaidSchema = z
  .object({
    reference: z.string().trim().min(1).max(120),
  })
  .strict();

export class MarkPaidDto extends createZodDto('MarkPaid', markPaidSchema) {}

export const updateVendorBankSchema = z
  .object({
    bankAccountHolder: z.string().trim().min(1).max(120).nullable(),
    bankIban: shebaSchema.nullable(),
    bankName: z.string().trim().max(80).nullable(),
  })
  .strict();

export class UpdateVendorBankDto extends createZodDto('UpdateVendorBank', updateVendorBankSchema) {}

export const assignOperatorSchema = z.object({ userId: z.uuid() }).strict();

export class AssignOperatorDto extends createZodDto('AssignOperator', assignOperatorSchema) {}

/** A manual correction, which must always carry its reason. */
export const adjustVendorSchema = z
  .object({
    delta: z.number().int().refine((v) => v !== 0, { message: 'An adjustment of zero does nothing' }),
    note: z.string().trim().min(3).max(500),
  })
  .strict();

export class AdjustVendorDto extends createZodDto('AdjustVendor', adjustVendorSchema) {}
