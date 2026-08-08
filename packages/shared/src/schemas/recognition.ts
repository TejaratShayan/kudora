import { z } from 'zod';

import { RECOGNITION_RULES } from '../constants.js';

/**
 * The send-recognition contract, defined once.
 *
 * This schema is the ONLY definition of what a valid send looks like. The API
 * validates with it and the composer validates with it, so the two cannot drift into
 * disagreeing about whether a message is long enough — which is the failure mode
 * where the UI happily enables a button the server then rejects.
 *
 * TWO KINDS OF RULE, deliberately separated:
 *
 *  - **Structural** rules are baked in: a message is required, at least one label is
 *    required, recipients must be unique. These are product invariants from §5 — "no
 *    message, no send — the story is the point" — and they never vary by tenant.
 *
 *  - **Numeric bounds** (min/max amount, message length, max labels) are RUNTIME
 *    SETTINGS, admin-editable without a deploy. So the schema is a FACTORY that takes
 *    the current limits. Hardcoding them here would make the admin panel silently
 *    ineffective, which is exactly the trap the Setting table exists to avoid.
 */

export interface RecognitionLimits {
  minAmount: number;
  maxAmount: number;
  messageMinLength: number;
  messageMaxLength: number;
  maxTags: number;
}

/** Falls back to the bootstrap constants when live settings are not to hand. */
export const DEFAULT_RECOGNITION_LIMITS: RecognitionLimits = {
  minAmount: RECOGNITION_RULES.minAmount,
  maxAmount: RECOGNITION_RULES.maxAmount,
  messageMinLength: RECOGNITION_RULES.messageMinLength,
  messageMaxLength: RECOGNITION_RULES.messageMaxLength,
  maxTags: RECOGNITION_RULES.maxTags,
};

export const visibilitySchema = z.enum(['PUBLIC', 'PRIVATE']);
export type RecognitionVisibility = z.infer<typeof visibilitySchema>;

const uuid = z.string().uuid();

export function makeSendRecognitionSchema(limits: RecognitionLimits = DEFAULT_RECOGNITION_LIMITS) {
  return z
    .object({
      /**
       * One message, one label set, N recipients — charged PER RECIPIENT (§5).
       * Unique because sending to the same person twice in one batch would charge
       * twice for a single act and skew the anti-collusion counters.
       */
      receiverIds: z
        .array(uuid)
        .min(1, 'Choose at least one person to thank')
        .max(20, 'Too many recipients in one send')
        .refine((ids) => new Set(ids).size === ids.length, {
          message: 'The same person appears twice',
        }),

      amount: z
        .number()
        .int('Kudos are whole numbers')
        .min(limits.minAmount, `The minimum is ${limits.minAmount}`)
        .max(limits.maxAmount, `The maximum is ${limits.maxAmount}`),

      /**
       * The story is the point. Trimmed before measuring so a message of spaces
       * cannot satisfy the minimum.
       */
      message: z
        .string()
        .trim()
        .min(limits.messageMinLength, `Say a little more — at least ${limits.messageMinLength} characters`)
        .max(limits.messageMaxLength, `Keep it under ${limits.messageMaxLength} characters`),

      tagIds: z
        .array(uuid)
        .min(1, 'Pick at least one label')
        .max(limits.maxTags, `Pick at most ${limits.maxTags} labels`)
        .refine((ids) => new Set(ids).size === ids.length, {
          message: 'The same label appears twice',
        }),

      visibility: visibilitySchema.default('PUBLIC'),
    })
    .strict();
}

export const sendRecognitionSchema = makeSendRecognitionSchema();
export type SendRecognitionInput = z.infer<typeof sendRecognitionSchema>;

/**
 * What the sender is charged in total. Multi-recipient sends cost amount × recipients
 * — one message does not buy N people a gift at single price.
 */
export function totalCostOf(input: Pick<SendRecognitionInput, 'amount' | 'receiverIds'>): number {
  return input.amount * input.receiverIds.length;
}
