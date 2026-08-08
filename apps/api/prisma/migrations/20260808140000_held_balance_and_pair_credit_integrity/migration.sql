-- Resolve the heldBalance model contradiction, and give PairCredit real integrity.
-- (Test review findings 1 and 3.)
--
-- FINDING 1 — heldBalance meant two different things.
-- The schema comment said "Spendable = earnedBalance - heldBalance", but the ledger
-- debits held coins straight out of EARNED via REDEEM_HOLD and left heldBalance at 0.
-- Verified on the seeded dev database: 24 REDEEM_HOLD entries totalling -1460, and
-- sum(heldBalance) = 0. A service following the comment would have double-counted
-- every hold, and nothing would have caught it.
--
-- Resolution: the LEDGER wins. earnedBalance is already net of open holds, so
-- `spendable == earnedBalance`, and heldBalance is a display-only derived counter.
-- This fails safe — forgetting heldBalance is now harmless, whereas under the other
-- model forgetting it let a user spend the same coins on two vouchers.
--
-- Consequence: `heldBalance <= earnedBalance` is now WRONG. Hold your entire balance
-- and you legitimately sit at earnedBalance = 0, heldBalance = 60.
ALTER TABLE "Wallet" DROP CONSTRAINT IF EXISTS "Wallet_held_within_earned";

-- Non-negativity still holds and is still enforced by Wallet_balances_non_negative.

-- FINDING 3 — PairCredit had no database-level integrity at all. It accepted
-- spendableTotal 99999 / forfeitedTotal -50 against receivedTotal 100, which would
-- silently corrupt the anti-trading cap that the whole no-trading guarantee rests on.
--
-- The cap itself cannot be a CHECK (it is a runtime, admin-editable Setting), but the
-- arithmetic identity and non-negativity can be, and now are.
ALTER TABLE "PairCredit"
  ADD CONSTRAINT "PairCredit_totals_non_negative" CHECK (
    "receivedTotal" >= 0 AND "spendableTotal" >= 0 AND "forfeitedTotal" >= 0
    AND "recognitionCount" >= 0
  ),
  -- Every Kudo received from a colleague is either spendable or forfeited by the cap.
  -- Nothing may vanish, and nothing may be conjured.
  ADD CONSTRAINT "PairCredit_splits_account_for_receipts" CHECK (
    "spendableTotal" + "forfeitedTotal" = "receivedTotal"
  );
