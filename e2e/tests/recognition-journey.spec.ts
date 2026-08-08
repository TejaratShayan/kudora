import { expect, test } from '@playwright/test';

import { notImplemented } from '../support/pending.js';

/**
 * JOURNEY 1 — send → receive → redeem.
 *
 * The whole product in one path: Amir thanks Sara from his monthly giving
 * allowance, Sara's earned balance grows by the same amount, and Sara spends it in
 * the rewards store.
 *
 * WHAT THIS MUST PROVE, and why each assertion is here rather than in a unit test:
 *   - the sender's GIVING balance falls by exactly the face value, in the UI
 *   - the receiver's EARNED balance rises by exactly the same amount
 *   - the recognition appears on the public feed with its message and tag
 *   - a redemption holds the coins immediately, so the same coins cannot back a
 *     second purchase before the first settles
 *   - nothing anywhere moves EARNED back into GIVING
 *
 * SKELETON. Every step throws until the app exists. See ../support/pending.ts.
 */
test.describe('a Kudo travels from one person’s allowance to another person’s reward', () => {
  test('sender is charged, receiver is credited, and the receiver can spend it', async ({
    page,
  }) => {
    // ── 1. Sign in as the sender ──────────────────────────────────────────────
    await page.goto('/');
    notImplemented(
      'sign in as the sending employee',
      'the web app login screen and a dev auth bypass (DEV_AUTH_BYPASS=true) that ' +
        'accepts a seeded sAMAccountName',
    );

    // ── 2. Record the starting balances ───────────────────────────────────────
    notImplemented(
      'read the sender’s giving balance from the header wallet',
      'a wallet component exposing giving and earned balances with stable test ids',
    );

    // ── 3. Compose and send a recognition ─────────────────────────────────────
    notImplemented(
      'open the composer, pick a recipient, choose a tag, write a message, send 50ᵏ',
      'POST /recognitions plus the composer UI. Remember: no message and no tag ' +
        'means no send — the journey must also cover the rejection.',
    );

    // ── 4. The sender’s giving balance fell by exactly the face value ─────────
    notImplemented(
      'assert giving balance decreased by 50 and earned balance is unchanged',
      'the wallet refreshing after a send',
    );

    // ── 5. The recognition is on the feed, in full ────────────────────────────
    notImplemented(
      'assert the new recognition is the first card on the feed with its message and tag',
      'GET /feed and the feed card component',
    );

    // ── 6. Sign in as the receiver and check the credit ───────────────────────
    notImplemented(
      'sign in as the receiver and assert earned balance rose by 50',
      'session switching in the e2e harness',
    );

    // ── 7. Redeem, and watch the coins be held rather than spent ──────────────
    notImplemented(
      'redeem a reward and assert the coins are HELD (spendable drops, earned does not)',
      'POST /redemptions, and a UI that distinguishes held from earned — the ' +
        'distinction is the whole reason REDEEM_HOLD exists',
    );

    // ── 8. Earned coins can never become giving coins ─────────────────────────
    notImplemented(
      'assert there is no path in the UI to move earned balance back into giving',
      'the rewards store and composer being the only two spend paths',
    );

    expect(true).toBe(true); // unreachable until the steps above are implemented
  });

  test('a recognition cannot be sent to yourself', async ({ page }) => {
    await page.goto('/');
    notImplemented(
      'attempt a self-send and assert the composer refuses it',
      'the composer excluding the current user from the recipient picker, backed ' +
        'by the Recognition_no_self_send CHECK constraint',
    );
  });

  test('a send larger than the remaining allowance is refused', async ({ page }) => {
    await page.goto('/');
    notImplemented(
      'spend the allowance down, then attempt one more send',
      'server-side balance checking; the Wallet_balances_non_negative CHECK is the ' +
        'last line of defence, not the user-facing one',
    );
  });

  test('the fourth 100ᵏ from the same colleague this season buys nothing', async ({ page }) => {
    // The anti-trading cap, seen from the user's side: the recognition still posts
    // and still appears on the feed, but the receiver's spendable balance stops at
    // the cap. Unit- and integration-tested already; this proves the UI tells the
    // truth about it.
    await page.goto('/');
    notImplemented(
      'send 100ᵏ four times between the same pair, then assert the receiver’s ' +
        'earned balance rose by only the 150ᵏ cap while all four cards are on the feed',
      'the composer, the feed, and a UI that explains the forfeit rather than ' +
        'silently crediting less than the card says',
    );
  });
});
