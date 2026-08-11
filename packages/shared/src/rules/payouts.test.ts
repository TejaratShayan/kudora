import { describe, expect, it } from 'vitest';

import {
  checkPayoutRequest,
  coinsToToman,
  isValidSheba,
  maskSheba,
  normaliseSheba,
  PAYOUT_DEFAULTS,
} from './payouts.js';

const base = {
  enabled: true,
  coins: 500,
  available: 1_000,
  minimumCoins: 100,
  hasBankDetails: true,
};

describe('coinsToToman', () => {
  it('multiplies whole coins by the whole rate', () => {
    expect(coinsToToman(340, 1_000)).toBe(340_000);
    expect(coinsToToman(1, 12_500)).toBe(12_500);
  });

  it('never returns a fraction or a negative', () => {
    // Money that can be a fraction is money that can be lost on the way to a bank.
    expect(Number.isInteger(coinsToToman(7.9, 1_000))).toBe(true);
    expect(coinsToToman(7.9, 1_000)).toBe(7_000);
    expect(coinsToToman(-50, 1_000)).toBe(0);
    expect(coinsToToman(50, -1_000)).toBe(0);
  });
});

describe('checkPayoutRequest', () => {
  it('accepts a request the supplier can afford', () => {
    expect(checkPayoutRequest(base)).toEqual({ ok: true });
  });

  it('refuses everything while payouts are switched off', () => {
    // Checked first: nothing else about the request matters yet.
    expect(checkPayoutRequest({ ...base, enabled: false })).toEqual({
      ok: false,
      reason: 'PAYOUTS_DISABLED',
    });
  });

  it('refuses before affordability when there is no account to pay', () => {
    // A café with no bank details should be told that, not told to sell more coffee.
    expect(checkPayoutRequest({ ...base, hasBankDetails: false, coins: 999_999 })).toEqual({
      ok: false,
      reason: 'NO_BANK_DETAILS',
    });
  });

  it('refuses a zero, negative or fractional amount', () => {
    for (const coins of [0, -100, 10.5]) {
      expect(checkPayoutRequest({ ...base, coins })).toEqual({ ok: false, reason: 'INVALID_AMOUNT' });
    }
  });

  it('reports the minimum, so the UI can say what it is', () => {
    expect(checkPayoutRequest({ ...base, coins: 99 })).toEqual({
      ok: false,
      reason: 'BELOW_MINIMUM',
      minimumCoins: 100,
    });
  });

  it('reports what is actually available when the request overreaches', () => {
    expect(checkPayoutRequest({ ...base, coins: 1_001 })).toEqual({
      ok: false,
      reason: 'INSUFFICIENT_BALANCE',
      available: 1_000,
    });
  });

  it('allows a request for the entire balance', () => {
    // Off-by-one here would strand a café's last coins for ever.
    expect(checkPayoutRequest({ ...base, coins: 1_000 })).toEqual({ ok: true });
  });

  it('ships switched off', () => {
    // A payout feature that is live before anyone has set a rate lets a café submit
    // a request against a number nobody chose.
    expect(PAYOUT_DEFAULTS.enabled).toBe(false);
  });
});

describe('sheba', () => {
  const VALID = 'IR820540102680020817909002';

  it('accepts a real Sheba number', () => {
    expect(isValidSheba(VALID)).toBe(true);
    expect(isValidSheba('IR062960000000100324200001')).toBe(true);
  });

  it('accepts the spacing people actually type', () => {
    expect(isValidSheba('IR82 0540 1026 8002 0817 9090 02')).toBe(true);
    expect(isValidSheba('ir82-0540-1026-8002-0817-9090-02')).toBe(true);
  });

  it('rejects a transposition that a length check would pass', () => {
    // The whole reason for the checksum: this is the same 26 characters, and the
    // money would land in a real account belonging to somebody else.
    expect(isValidSheba('IR820540102680020817909020')).toBe(false);
  });

  it('rejects a single wrong digit', () => {
    expect(isValidSheba('IR820540102680020817909003')).toBe(false);
  });

  it('rejects wrong shapes outright', () => {
    expect(isValidSheba('')).toBe(false);
    expect(isValidSheba('IR8205401026800208179090')).toBe(false); // too short
    expect(isValidSheba('DE89370400440532013000')).toBe(false); // valid IBAN, wrong country
    expect(isValidSheba('IR82054010268002081790900A')).toBe(false); // letter in the digits
  });

  it('normalises to the stored form', () => {
    expect(normaliseSheba('ir82 0540-1026 8002 0817 9090 02')).toBe(VALID);
  });

  it('masks all but the last four digits', () => {
    const masked = maskSheba(VALID);
    expect(masked.endsWith('9002')).toBe(true);
    // A counter device anybody can walk up to must not display a full account number.
    expect(masked).not.toContain('054010268');
  });
});
