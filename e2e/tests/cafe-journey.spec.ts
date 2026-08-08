import { expect, test } from '@playwright/test';

import { notImplemented } from '../support/pending.js';

/**
 * JOURNEY 2 — buy a coffee → show the code → the barista burns it.
 *
 * Two actors, two devices: the employee's phone and the shared counter device
 * running as CAFE_OPERATOR. That split is the point of the journey — the counter
 * device is the least privileged role in the system and must be able to do exactly
 * one thing.
 *
 * WHAT THIS MUST PROVE:
 *   - coins are held at BUY, not at burn (otherwise one balance backs ten vouchers)
 *   - the voucher shows a QR and a typed fallback code (HX*6-TNVS), because the
 *     scanner fails at a noisy counter
 *   - the barista burning it converts the hold into a spend and marks the
 *     redemption FULFILLED
 *   - a second scan of the same code is refused, with "already claimed" rather than
 *     a generic error
 *   - an expired voucher is refused and its coins come back
 *   - the CAFE_OPERATOR can reach the burn screen and nothing else
 *
 * SKELETON. Every step throws until the app exists. See ../support/pending.ts.
 */
test.describe('a coffee is bought on a phone and burned at the counter', () => {
  test('buy holds the coins, burn spends them, and the second scan is refused', async ({
    browser,
  }) => {
    // Two contexts, because this genuinely is two devices.
    const phone = await browser.newContext();
    const counter = await browser.newContext();

    try {
      const employee = await phone.newPage();
      const barista = await counter.newPage();

      // ── 1. Employee with an earned balance opens the café ───────────────────
      await employee.goto('/');
      notImplemented(
        'sign in as an employee with enough earned balance and open the CAFE category',
        'the rewards store filtered by category — nothing may branch on a reward ' +
          'slug; behaviour comes from category and fulfillmentType',
      );

      // ── 2. Buy: the coins are HELD, not spent ──────────────────────────────
      notImplemented(
        'tap Buy on a 60ᵏ item and assert spendable falls by 60 while earned does not',
        'POST /redemptions issuing an INSTANT_VOUCHER and posting REDEEM_HOLD',
      );

      // ── 3. The voucher shows a QR and a readable fallback code ─────────────
      notImplemented(
        'assert a QR is rendered and a grouped fallback code like HX*6-TNVS is shown',
        'the voucher screen; the code must come from the Crockford-style alphabet ' +
          'with I/L/O/U removed, formatted for reading aloud',
      );

      // ── 4. There is no approval step ───────────────────────────────────────
      notImplemented(
        'assert the redemption went straight to APPROVED with no admin action',
        'requiresApproval = false on café items — a coffee that needs sign-off is ' +
          'not a coffee',
      );

      // ── 5. The barista burns it ────────────────────────────────────────────
      await barista.goto('/');
      notImplemented(
        'sign in on the counter device as CAFE_OPERATOR and type the code',
        'the counter screen and POST /vouchers/:code/burn',
      );
      notImplemented(
        'assert the burn succeeds, names the item, and records which operator did it',
        'the burn recording redeemedById so counter disputes are resolvable',
      );

      // ── 6. The employee’s screen settles ───────────────────────────────────
      notImplemented(
        'assert the employee’s redemption is FULFILLED and earned balance fell by 60',
        'the hold converting to a spend via a zero-delta REDEEM entry',
      );

      // ── 7. The second scan is refused, and says why ────────────────────────
      notImplemented(
        'scan the same code again and assert it is refused as ALREADY_REDEEMED',
        'the conditional UPDATE ... WHERE redeemedAt IS NULL, and a counter UI that ' +
          'distinguishes "already claimed" from "expired" — the barista needs to ' +
          'know which',
      );

      expect(true).toBe(true); // unreachable until the steps above are implemented
    } finally {
      await phone.close();
      await counter.close();
    }
  });

  test('an expired voucher is refused and the coins come back', async ({ page }) => {
    await page.goto('/');
    notImplemented(
      'buy an item, let the voucher pass its TTL, attempt a burn, then assert it is ' +
        'refused as EXPIRED and the earned balance is whole again',
      'the expiry sweep posting REFUND and cancelling the redemption. The TTL is 15 ' +
        'minutes by design, so this test needs an admin-set short TTL or a clock ' +
        'control — not a 15-minute wait.',
    );
  });

  test('the daily limit stops a third coffee', async ({ page }) => {
    await page.goto('/');
    notImplemented(
      'buy an item up to its dailyLimitPerUser, then assert Buy is disabled with a ' +
        'message naming the limit',
      'dailyLimitPerUser enforcement keyed on dayKey in COMPANY_TIMEZONE, not on ' +
        'the browser’s idea of today',
    );
  });

  test('the café operator can burn vouchers and reach nothing else', async ({ page }) => {
    // The narrowest role in the system, on a shared device that is often left
    // unlocked. If this test ever passes trivially, check it is actually asserting.
    await page.goto('/');
    notImplemented(
      'sign in as CAFE_OPERATOR and assert the wallet, feed, admin and user pages ' +
        'are all unreachable',
      'route guards plus server-side authorisation — hiding a nav item is not a ' +
        'permission',
    );
  });
});
