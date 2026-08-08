import { describe, expect, it } from 'vitest';

import {
  VOUCHER_ALPHABET,
  checkCafePurchase,
  formatVoucherCode,
  generateVoucherCode,
  isVoucherBurnable,
  voucherExpiresAt,
} from './cafe.js';

const item = {
  isActive: true,
  cost: 60,
  stock: null as number | null,
  dailyLimitPerUser: 2,
};

describe('checkCafePurchase', () => {
  it('allows a purchase the user can afford', () => {
    expect(
      checkCafePurchase({ item, spendableBalance: 300, redeemedToday: 0 }),
    ).toEqual({ ok: true });
  });

  it('refuses when the earned balance is short, and says by how much', () => {
    const r = checkCafePurchase({ item, spendableBalance: 45, redeemedToday: 0 });
    expect(r).toEqual({ ok: false, reason: 'INSUFFICIENT_BALANCE', shortfall: 15 });
  });

  it('refuses at exactly one Kudo short', () => {
    const r = checkCafePurchase({ item, spendableBalance: 59, redeemedToday: 0 });
    expect(r).toEqual({ ok: false, reason: 'INSUFFICIENT_BALANCE', shortfall: 1 });
  });

  it('allows a purchase that spends the balance exactly to zero', () => {
    expect(checkCafePurchase({ item, spendableBalance: 60, redeemedToday: 0 }).ok).toBe(true);
  });

  it('enforces the daily limit', () => {
    const r = checkCafePurchase({ item, spendableBalance: 300, redeemedToday: 2 });
    expect(r).toEqual({ ok: false, reason: 'DAILY_LIMIT_REACHED', limit: 2 });
  });

  it('treats a null daily limit as unlimited', () => {
    const unlimited = { ...item, dailyLimitPerUser: null };
    expect(checkCafePurchase({ item: unlimited, spendableBalance: 999, redeemedToday: 40 }).ok).toBe(true);
  });

  it('refuses when the item is out of stock', () => {
    const soldOut = { ...item, stock: 0 };
    expect(checkCafePurchase({ item: soldOut, spendableBalance: 300, redeemedToday: 0 })).toEqual({
      ok: false,
      reason: 'OUT_OF_STOCK',
    });
  });

  it('refuses when an admin has deactivated the item', () => {
    const off = { ...item, isActive: false };
    expect(checkCafePurchase({ item: off, spendableBalance: 300, redeemedToday: 0 })).toEqual({
      ok: false,
      reason: 'NOT_AVAILABLE',
    });
  });

  it('reports unavailability before balance, so a broke user is not told to top up a dead item', () => {
    const off = { ...item, isActive: false };
    expect(checkCafePurchase({ item: off, spendableBalance: 0, redeemedToday: 0 }).reason).toBe(
      'NOT_AVAILABLE',
    );
  });

  it('never counts held coins as spendable', () => {
    // spendableBalance is earned - held; the caller computes it. A user with 100
    // earned but 60 already held for another voucher cannot buy a 60 coffee.
    expect(checkCafePurchase({ item, spendableBalance: 40, redeemedToday: 0 }).ok).toBe(false);
  });
});

describe('generateVoucherCode', () => {
  it('produces codes of the requested length from the safe alphabet', () => {
    const code = generateVoucherCode(8, () => 0.5);
    expect(code).toHaveLength(8);
    for (const ch of code) expect(VOUCHER_ALPHABET).toContain(ch);
  });

  it('excludes characters that get misread at a counter', () => {
    for (const ambiguous of ['I', 'L', 'O', 'U', '0', '1']) {
      expect(VOUCHER_ALPHABET).not.toContain(ambiguous);
    }
  });

  it('is uniformly distributed enough to avoid collisions in practice', () => {
    const seen = new Set<string>();
    let seed = 12345;
    const rng = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    for (let i = 0; i < 5000; i++) seen.add(generateVoucherCode(8, rng));
    expect(seen.size).toBe(5000);
  });

  it('formats a code into counter-readable groups without changing its value', () => {
    expect(formatVoucherCode('ABCD2345')).toBe('ABCD-2345');
    expect(formatVoucherCode('ABCD2345').replace('-', '')).toBe('ABCD2345');
  });
});

describe('voucher lifetime', () => {
  const now = new Date('2026-08-05T10:00:00Z');

  it('expires after the configured TTL', () => {
    expect(voucherExpiresAt(now, 15).toISOString()).toBe('2026-08-05T10:15:00.000Z');
  });

  it('falls back to a short default when the reward has no TTL set', () => {
    expect(voucherExpiresAt(now, null).getTime()).toBeGreaterThan(now.getTime());
  });

  it('is burnable while unredeemed and unexpired', () => {
    const v = { expiresAt: new Date('2026-08-05T10:10:00Z'), redeemedAt: null };
    expect(isVoucherBurnable(v, now)).toEqual({ ok: true });
  });

  it('refuses a voucher that already expired', () => {
    const v = { expiresAt: new Date('2026-08-05T09:59:00Z'), redeemedAt: null };
    expect(isVoucherBurnable(v, now)).toEqual({ ok: false, reason: 'EXPIRED' });
  });

  it('refuses a second burn of the same voucher — this is the double-spend guard', () => {
    const v = {
      expiresAt: new Date('2026-08-05T10:10:00Z'),
      redeemedAt: new Date('2026-08-05T10:02:00Z'),
    };
    expect(isVoucherBurnable(v, now)).toEqual({ ok: false, reason: 'ALREADY_REDEEMED' });
  });

  it('reports an already-redeemed expired voucher as redeemed, not expired', () => {
    // The barista needs to know it was used, not that it went stale.
    const v = {
      expiresAt: new Date('2026-08-05T09:00:00Z'),
      redeemedAt: new Date('2026-08-05T08:55:00Z'),
    };
    expect(isVoucherBurnable(v, now).reason).toBe('ALREADY_REDEEMED');
  });
});
