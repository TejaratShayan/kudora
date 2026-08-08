import { describe, expect, it } from 'vitest';

import {
  DEFAULT_RECOGNITION_LIMITS,
  makeSendRecognitionSchema,
  sendRecognitionSchema,
  totalCostOf,
} from './recognition.js';

const id = (n: number): string => `019fd400-0000-7000-8000-00000000000${n}`;

const valid = {
  receiverIds: [id(1)],
  amount: 25,
  message: 'Stayed late to unblock the customer, and never mentioned it afterwards.',
  tagIds: [id(2)],
  visibility: 'PUBLIC' as const,
};

describe('sendRecognitionSchema — the rule both the API and the composer obey', () => {
  it('accepts a well-formed recognition', () => {
    expect(sendRecognitionSchema.parse(valid)).toMatchObject({ amount: 25 });
  });

  it('defaults visibility to PUBLIC — recognition is public by default (§1)', () => {
    const { visibility: _omitted, ...withoutVisibility } = valid;
    expect(sendRecognitionSchema.parse(withoutVisibility).visibility).toBe('PUBLIC');
  });

  it('accepts an explicit PRIVATE send', () => {
    expect(sendRecognitionSchema.parse({ ...valid, visibility: 'PRIVATE' }).visibility).toBe(
      'PRIVATE',
    );
  });

  // ── the two rules the brief calls non-negotiable ───────────────────────────
  it('REFUSES a send with no message — no message, no send', () => {
    expect(() => sendRecognitionSchema.parse({ ...valid, message: '' })).toThrow();
  });

  it('refuses a message of only whitespace, which would satisfy a naive length check', () => {
    expect(() => sendRecognitionSchema.parse({ ...valid, message: '              ' })).toThrow();
  });

  it('refuses a message shorter than the minimum', () => {
    expect(() => sendRecognitionSchema.parse({ ...valid, message: 'thanks' })).toThrow();
  });

  it('trims the message before storing, so trailing space cannot pad it out', () => {
    const parsed = sendRecognitionSchema.parse({ ...valid, message: `  ${valid.message}  ` });
    expect(parsed.message).toBe(valid.message);
  });

  it('REFUSES a send with no label', () => {
    expect(() => sendRecognitionSchema.parse({ ...valid, tagIds: [] })).toThrow();
  });

  it('refuses more than the configured number of labels', () => {
    expect(() =>
      sendRecognitionSchema.parse({ ...valid, tagIds: [id(1), id(2), id(3), id(4)] }),
    ).toThrow();
  });

  it('refuses the same label twice', () => {
    expect(() => sendRecognitionSchema.parse({ ...valid, tagIds: [id(2), id(2)] })).toThrow();
  });

  // ── amounts ────────────────────────────────────────────────────────────────
  it('refuses a fractional amount — Kudos are whole', () => {
    expect(() => sendRecognitionSchema.parse({ ...valid, amount: 12.5 })).toThrow();
  });

  it('refuses zero and negative amounts', () => {
    expect(() => sendRecognitionSchema.parse({ ...valid, amount: 0 })).toThrow();
    expect(() => sendRecognitionSchema.parse({ ...valid, amount: -25 })).toThrow();
  });

  it('refuses an amount above the configured maximum', () => {
    expect(() =>
      sendRecognitionSchema.parse({ ...valid, amount: DEFAULT_RECOGNITION_LIMITS.maxAmount + 1 }),
    ).toThrow();
  });

  it('accepts exactly the minimum and exactly the maximum', () => {
    expect(
      sendRecognitionSchema.parse({ ...valid, amount: DEFAULT_RECOGNITION_LIMITS.minAmount }),
    ).toBeTruthy();
    expect(
      sendRecognitionSchema.parse({ ...valid, amount: DEFAULT_RECOGNITION_LIMITS.maxAmount }),
    ).toBeTruthy();
  });

  // ── recipients ─────────────────────────────────────────────────────────────
  it('refuses an empty recipient list', () => {
    expect(() => sendRecognitionSchema.parse({ ...valid, receiverIds: [] })).toThrow();
  });

  it('refuses the same recipient twice in one batch', () => {
    // Would charge twice for one act and skew the anti-collusion counters.
    expect(() =>
      sendRecognitionSchema.parse({ ...valid, receiverIds: [id(1), id(1)] }),
    ).toThrow();
  });

  it('accepts a genuine multi-recipient send', () => {
    const parsed = sendRecognitionSchema.parse({
      ...valid,
      receiverIds: [id(1), id(2), id(3)],
    });
    expect(parsed.receiverIds).toHaveLength(3);
  });

  it('rejects unknown fields rather than silently dropping them', () => {
    // .strict() matters: a client sending `senderId` must not think it was honoured.
    expect(() =>
      sendRecognitionSchema.parse({ ...valid, senderId: id(9) } as never),
    ).toThrow();
  });
});

describe('limits come from runtime settings, not from the schema', () => {
  it('honours admin-tuned bounds', () => {
    const strict = makeSendRecognitionSchema({
      minAmount: 10,
      maxAmount: 50,
      messageMinLength: 20,
      messageMaxLength: 200,
      maxTags: 2,
    });

    expect(() => strict.parse({ ...valid, amount: 5 })).toThrow();
    expect(() => strict.parse({ ...valid, amount: 100 })).toThrow();
    expect(strict.parse({ ...valid, amount: 50 })).toBeTruthy();
    expect(() => strict.parse({ ...valid, tagIds: [id(1), id(2), id(3)] })).toThrow();
  });

  it('still enforces the structural rules whatever the limits say', () => {
    // A tenant cannot configure away "a message and a label are required".
    const loose = makeSendRecognitionSchema({
      minAmount: 1,
      maxAmount: 10_000,
      messageMinLength: 1,
      messageMaxLength: 5_000,
      maxTags: 10,
    });
    expect(() => loose.parse({ ...valid, tagIds: [] })).toThrow();
    expect(() => loose.parse({ ...valid, message: '' })).toThrow();
    expect(() => loose.parse({ ...valid, receiverIds: [] })).toThrow();
  });
});

describe('totalCostOf', () => {
  it('charges per recipient — one message does not buy N gifts at single price', () => {
    expect(totalCostOf({ amount: 25, receiverIds: [id(1), id(2), id(3)] })).toBe(75);
  });

  it('is the amount itself for a single recipient', () => {
    expect(totalCostOf({ amount: 25, receiverIds: [id(1)] })).toBe(25);
  });
});
