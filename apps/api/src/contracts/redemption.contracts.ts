/**
 * Redemption contracts (feature 6).
 *
 * `decisionNote` is optional on approve and MANDATORY on reject. Approving needs no
 * explanation — the request was fine. Rejecting takes something somebody asked for
 * and gives it back with a no, and "why" is the entire content of that interaction.
 */
import { z } from 'zod';

import { createZodDto } from '../common/validation/zod-dto.js';

export const redemptionStatusSchema = z.enum([
  'REQUESTED',
  'APPROVED',
  'FULFILLED',
  'REJECTED',
  'CANCELLED',
]);

export const requestRedemptionSchema = z
  .object({
    rewardId: z.uuid(),
    /** The requester's own note — "size L please". Never required. */
    notes: z.string().trim().max(500).nullable().default(null),
  })
  .strict();

export class RequestRedemptionDto extends createZodDto(
  'RequestRedemption',
  requestRedemptionSchema,
) {}

export const approveRedemptionSchema = z
  .object({ decisionNote: z.string().trim().max(500).nullable().default(null) })
  .strict();

export class ApproveRedemptionDto extends createZodDto(
  'ApproveRedemption',
  approveRedemptionSchema,
) {}

export const rejectRedemptionSchema = z
  .object({
    /** Mandatory and substantial: a refusal without a reason is just a silence. */
    decisionNote: z.string().trim().min(5).max(500),
  })
  .strict();

export class RejectRedemptionDto extends createZodDto('RejectRedemption', rejectRedemptionSchema) {}

export const fulfilRedemptionSchema = z
  .object({ trackingRef: z.string().trim().max(200).nullable().default(null) })
  .strict();

export class FulfilRedemptionDto extends createZodDto('FulfilRedemption', fulfilRedemptionSchema) {}

/**
 * Bulk decisions.
 *
 * Capped at 100 because the whole batch runs as individual transactions and a
 * runaway list would hold a request open for minutes. The response reports each id's
 * outcome rather than a single boolean — in a batch, "some of these were already
 * decided by your colleague" is the normal case, not an error.
 */
export const bulkDecisionSchema = z
  .object({
    ids: z.array(z.uuid()).min(1).max(100),
    decision: z.enum(['APPROVE', 'REJECT']),
    decisionNote: z.string().trim().max(500).nullable().default(null),
  })
  .strict()
  .refine((v) => v.decision !== 'REJECT' || (v.decisionNote?.trim().length ?? 0) >= 5, {
    path: ['decisionNote'],
    message: 'Rejecting needs a reason the person can read',
  });

export class BulkDecisionDto extends createZodDto('BulkDecision', bulkDecisionSchema) {}

export const burnVoucherSchema = z
  .object({
    /** Uppercased and trimmed by the service — counter staff type these by hand. */
    code: z.string().trim().min(4).max(32),
    counterNote: z.string().trim().max(200).nullable().default(null),
  })
  .strict();

export class BurnVoucherDto extends createZodDto('BurnVoucher', burnVoucherSchema) {}
