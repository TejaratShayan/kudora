/**
 * Supplier settlement: turning earned Kudos back into money.
 *
 * A café sells coffee for Kudos. Those Kudos are worthless to the café until the
 * company buys them back, so the loop has to close somewhere — this is where.
 *
 *   1. An employee's voucher is burned at the counter. The coins they spent are
 *      credited to the SUPPLIER of that reward, in the same transaction as the
 *      burn (VendorLedgerEntry, type SALE).
 *   2. A café operator requests a payout of some or all of that balance. The coins
 *      are HELD immediately, exactly as an employee's coins are held at redemption
 *      — otherwise two requests could each promise the same balance.
 *   3. An administrator approves, then records the bank transfer. The hold becomes
 *      a spend, and the coins leave circulation.
 *   4. A rejected or cancelled request releases the hold, in full.
 *
 * ── The rate is frozen at request time ───────────────────────────────────────
 *
 * `tomanPerKudo` is admin-editable. If the amount owed were recomputed at payment
 * time, an administrator editing the rate on Tuesday would silently re-price every
 * request already sitting in the queue — including ones the café submitted on
 * Monday having read a number off the screen. The request stores the rate it was
 * made at and the amount that follows from it, and neither ever changes. This is
 * the same rule the reward catalogue already follows for `Redemption.cost`.
 *
 * ── Toman, and integers ──────────────────────────────────────────────────────
 *
 * Amounts are whole Toman (IRT), never Rial, never floats. Toman is what prices
 * are actually quoted in, and money that can be a fraction is money that can be
 * lost to rounding on the way to a bank.
 */

export const PAYOUT_DEFAULTS = {
  /**
   * Off until an administrator has set a rate and a bank account. A payout feature
   * that is live before anyone has decided what a Kudo is worth would let a café
   * submit a request against a number nobody chose.
   */
  enabled: false,
  /** Toman paid per 1 Kudo. A starting point, not a valuation. */
  tomanPerKudo: 1_000,
  /** Below this, a transfer costs more in bank fees and admin time than it moves. */
  minimumCoins: 100,
} as const;

/** Whole Toman owed for `coins` at `tomanPerKudo`. */
export function coinsToToman(coins: number, tomanPerKudo: number): number {
  return Math.max(0, Math.trunc(coins)) * Math.max(0, Math.trunc(tomanPerKudo));
}

export interface PayoutRequestInput {
  /** `payout.enabled` from settings. */
  enabled: boolean;
  coins: number;
  /** The supplier's unheld coin balance. */
  available: number;
  minimumCoins: number;
  /** Money cannot be sent to an account nobody has entered. */
  hasBankDetails: boolean;
}

export type PayoutRequestCheck =
  | { ok: true; reason?: undefined }
  | { ok: false; reason: 'PAYOUTS_DISABLED' }
  | { ok: false; reason: 'NO_BANK_DETAILS' }
  | { ok: false; reason: 'INVALID_AMOUNT' }
  | { ok: false; reason: 'BELOW_MINIMUM'; minimumCoins: number }
  | { ok: false; reason: 'INSUFFICIENT_BALANCE'; available: number };

/**
 * Order matters, and it is the same principle the café purchase check follows:
 * report what is structurally impossible before what is merely unaffordable. A
 * café with no bank account on file should be told that, not told to sell more
 * coffee.
 */
export function checkPayoutRequest({
  enabled,
  coins,
  available,
  minimumCoins,
  hasBankDetails,
}: PayoutRequestInput): PayoutRequestCheck {
  if (!enabled) return { ok: false, reason: 'PAYOUTS_DISABLED' };
  if (!hasBankDetails) return { ok: false, reason: 'NO_BANK_DETAILS' };
  if (!Number.isInteger(coins) || coins <= 0) return { ok: false, reason: 'INVALID_AMOUNT' };
  if (coins < minimumCoins) return { ok: false, reason: 'BELOW_MINIMUM', minimumCoins };
  if (coins > available) return { ok: false, reason: 'INSUFFICIENT_BALANCE', available };
  return { ok: true };
}

// ─────────────────────────────────────────────────────────────────────────────
// Sheba (Iranian IBAN)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * An Iranian Sheba number is `IR` followed by 24 digits — 26 characters in total.
 *
 * Validated by its check digits rather than only its shape, because the failure
 * this prevents is expensive and silent: a transposed digit passes any length
 * check, and the money goes to a real account belonging to somebody else. ISO 7064
 * mod-97 catches every single-digit error and every transposition of adjacent
 * digits, which is exactly the class of mistake made when typing 24 digits off a
 * bank statement.
 */
const SHEBA_LENGTH = 26;

export function normaliseSheba(input: string): string {
  return input.replace(/[\s-]/g, '').toUpperCase();
}

export function isValidSheba(input: string): boolean {
  const value = normaliseSheba(input);
  if (value.length !== SHEBA_LENGTH) return false;
  if (!/^IR\d{24}$/.test(value)) return false;

  // Move the country code and check digits to the end, then read letters as
  // numbers (A = 10 … Z = 35) and take the whole thing mod 97.
  const rearranged = value.slice(4) + value.slice(0, 4);
  let remainder = 0;
  for (const character of rearranged) {
    const digits = /\d/.test(character)
      ? character
      : String(character.charCodeAt(0) - 'A'.charCodeAt(0) + 10);
    // Chunked rather than one big number: 26 characters overflow Number's exact
    // integer range, and a silently rounded IBAN validates as whatever it rounded to.
    for (const digit of digits) {
      remainder = (remainder * 10 + Number(digit)) % 97;
    }
  }
  return remainder === 1;
}

/** `IR** **** **** 1234` — enough to recognise an account, not enough to use one. */
export function maskSheba(input: string): string {
  const value = normaliseSheba(input);
  if (value.length !== SHEBA_LENGTH) return '••••';
  return `IR•••••••••••••••••••${value.slice(-4)}`;
}
