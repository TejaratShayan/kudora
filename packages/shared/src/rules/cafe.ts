/**
 * Café counter flow.
 *
 * A user with earned Kudos buys a coffee at the in-house café:
 *
 *   1. Employee taps "Buy" in the rewards store (CAFE category).
 *   2. Coins are HELD immediately (REDEEM_HOLD) and a single-use voucher is issued.
 *   3. The app shows a QR plus a short typed fallback code.
 *   4. Café staff (CAFE_OPERATOR) scan or type it; the voucher is burned.
 *   5. The hold converts to a spend (REDEEM) and the redemption becomes FULFILLED.
 *   6. If it expires unburned, a sweep job releases the hold (REFUND).
 *
 * Design decisions worth stating:
 *
 * - Coins are held at issue, not at burn. Otherwise a user could issue ten vouchers
 *   against one balance and spend them all before any settled.
 * - The voucher has a short TTL. A long-lived transferable code becomes an informal
 *   secondary currency, which is exactly what note 1 is trying to prevent.
 * - No approval step. A coffee that needs an HR admin's sign-off is not a coffee.
 *   `requiresApproval` stays available per item so admins can decide otherwise.
 * - The café operator role can burn vouchers and nothing else. It runs on a shared
 *   counter device, so it must be the least privileged role in the system.
 */

/**
 * Crockford-style alphabet: no I, L, O, U, 0 or 1. Those get misread and misspoken
 * at a noisy counter, and U is dropped to avoid accidental profanity.
 * 32 symbols, so an 8-character code carries 40 bits of entropy.
 */
export const VOUCHER_ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ*~';

export const CAFE_DEFAULTS = {
  voucherCodeLength: 8,
  /** Deliberately short — show it at the counter now. */
  voucherTtlMinutes: 15,
  /** Sensible starting point for a coffee; admin-editable per item. */
  suggestedDailyLimitPerUser: 2,
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// Purchase eligibility
// ─────────────────────────────────────────────────────────────────────────────

export interface CafeItemState {
  isActive: boolean;
  cost: number;
  /** null = unlimited. */
  stock: number | null;
  /** null = unlimited. */
  dailyLimitPerUser: number | null;
}

export interface CafePurchaseInput {
  item: CafeItemState;
  /**
   * Pass `Wallet.earnedBalance` directly.
   *
   * Do NOT subtract `Wallet.heldBalance`. `REDEEM_HOLD` posts a negative delta
   * against the EARNED wallet when a voucher is issued, so `earnedBalance` is
   * already net of every open hold; subtracting again would double-count and
   * wrongly refuse purchases the user can afford. `heldBalance` is a display-only
   * counter. See the comment on Wallet.heldBalance in schema.prisma.
   */
  spendableBalance: number;
  /** Redemptions of this item by this user today, in the company timezone. */
  redeemedToday: number;
}

export type CafePurchaseCheck =
  | { ok: true; reason?: undefined }
  | { ok: false; reason: 'NOT_AVAILABLE' }
  | { ok: false; reason: 'OUT_OF_STOCK' }
  | { ok: false; reason: 'DAILY_LIMIT_REACHED'; limit: number }
  | { ok: false; reason: 'INSUFFICIENT_BALANCE'; shortfall: number };

/**
 * Order matters: availability is reported before affordability, so a user is never
 * told to earn more Kudos for something they could not buy anyway. Errors carry the
 * number the UI needs to say something useful ("you need 15ᵏ more").
 */
export function checkCafePurchase({
  item,
  spendableBalance,
  redeemedToday,
}: CafePurchaseInput): CafePurchaseCheck {
  if (!item.isActive) return { ok: false, reason: 'NOT_AVAILABLE' };
  if (item.stock !== null && item.stock <= 0) return { ok: false, reason: 'OUT_OF_STOCK' };

  if (item.dailyLimitPerUser !== null && redeemedToday >= item.dailyLimitPerUser) {
    return { ok: false, reason: 'DAILY_LIMIT_REACHED', limit: item.dailyLimitPerUser };
  }

  if (spendableBalance < item.cost) {
    return { ok: false, reason: 'INSUFFICIENT_BALANCE', shortfall: item.cost - spendableBalance };
  }

  return { ok: true };
}

// ─────────────────────────────────────────────────────────────────────────────
// Vouchers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Random single-use code. Not derived from the user, reward or timestamp — a
 * guessable or decodable code would let someone else's coffee be claimed, and would
 * leak who bought what.
 *
 * `rng` is injectable so tests are deterministic; production passes a CSPRNG.
 */
export function generateVoucherCode(
  length: number = CAFE_DEFAULTS.voucherCodeLength,
  rng: () => number = Math.random,
): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    const index = Math.floor(rng() * VOUCHER_ALPHABET.length);
    /**
     * The fallback is a LITERAL, not `VOUCHER_ALPHABET[0]`.
     *
     * Under `noUncheckedIndexedAccess` an indexed read is `string | undefined`, and
     * so is the obvious fallback — so the old `a[i] ?? a[0]` could still append the
     * string "undefined" to a voucher code if `rng()` ever returned exactly 1. A
     * code containing "undefined" is a support call and a burnt coffee.
     */
    out += VOUCHER_ALPHABET[index] ?? '2';
  }
  return out;
}

/** Groups the code for reading aloud. Presentation only — never stored hyphenated. */
export function formatVoucherCode(code: string): string {
  return code.length > 4 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

export function voucherExpiresAt(now: Date, ttlMinutes: number | null | undefined): Date {
  const ttl = ttlMinutes && ttlMinutes > 0 ? ttlMinutes : CAFE_DEFAULTS.voucherTtlMinutes;
  return new Date(now.getTime() + ttl * 60_000);
}

export interface VoucherState {
  expiresAt: Date;
  redeemedAt: Date | null;
}

export type VoucherBurnCheck =
  | { ok: true; reason?: undefined }
  | { ok: false; reason: 'ALREADY_REDEEMED' }
  | { ok: false; reason: 'EXPIRED' };

/**
 * The double-spend guard. `ALREADY_REDEEMED` is checked first: for a stale used
 * voucher the barista needs to know it was already claimed, not that it timed out.
 *
 * This is advisory only — the authoritative guard is the conditional UPDATE that
 * sets `redeemedAt` where it is still null, inside the burn transaction. Two
 * simultaneous scans must not both succeed.
 */
export function isVoucherBurnable(v: VoucherState, now: Date = new Date()): VoucherBurnCheck {
  if (v.redeemedAt !== null) return { ok: false, reason: 'ALREADY_REDEEMED' };
  if (v.expiresAt.getTime() <= now.getTime()) return { ok: false, reason: 'EXPIRED' };
  return { ok: true };
}
