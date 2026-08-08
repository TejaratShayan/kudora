-- Feature 5: reward integrity, before an API can write these columns.
--
-- `Reward` has carried no CHECK constraints since init. That was survivable while
-- the only writer was the seed; it stops being survivable the moment an admin form
-- can PATCH it. Every constraint below is a rule the product already relies on and
-- has so far only asserted in prose.
--
-- THE COHERENCE RULE IS THE INTERESTING ONE. An INSTANT_VOUCHER reward that also
-- requires approval is not a slow voucher — it is a broken one: the redemption path
-- issues the code at request time, so approval would arrive after the coffee. "A
-- coffee that needs sign-off is not a coffee" has been a comment in this codebase
-- since the café flow was designed; this makes it a fact.
--
-- HAND-EDITED and IDEMPOTENT, as always here.

-- Money and counts. `cost > 0` matters more than it looks: a reward costing 0 would
-- be redeemable without limit and would post a zero-delta ledger entry, which the
-- reconciliation job reads as a bug in the ledger rather than in the catalogue.
DO $$ BEGIN
    ALTER TABLE "Reward" ADD CONSTRAINT "Reward_cost_positive" CHECK ("cost" > 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "Reward" ADD CONSTRAINT "Reward_stock_non_negative"
        CHECK ("stock" IS NULL OR "stock" >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "Reward" ADD CONSTRAINT "Reward_lowStockAt_non_negative"
        CHECK ("lowStockAt" IS NULL OR "lowStockAt" >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "Reward" ADD CONSTRAINT "Reward_etaDays_non_negative"
        CHECK ("etaDays" IS NULL OR "etaDays" >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- A daily limit of 0 would read as "unlimited" to a careless query and as "never" to
-- a careful one. NULL is the only way to say unlimited.
DO $$ BEGIN
    ALTER TABLE "Reward" ADD CONSTRAINT "Reward_dailyLimitPerUser_positive"
        CHECK ("dailyLimitPerUser" IS NULL OR "dailyLimitPerUser" > 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- A voucher whose lifetime is zero is expired at the moment it is issued: the user
-- is charged, the code never works, and the refund waits for the expiry sweep.
DO $$ BEGIN
    ALTER TABLE "Reward" ADD CONSTRAINT "Reward_voucherTtlMinutes_positive"
        CHECK ("voucherTtlMinutes" IS NULL OR "voucherTtlMinutes" > 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Both languages, always — same reasoning as Vendor and Tag. A missing translation
-- renders as a blank card in the other locale.
DO $$ BEGIN
    ALTER TABLE "Reward" ADD CONSTRAINT "Reward_title_bilingual"
        CHECK (
            "title" ? 'en' AND "title" ? 'fa'
            AND length(btrim("title"->>'en')) > 0
            AND length(btrim("title"->>'fa')) > 0
        );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- The coherence rule. An instant voucher is issued at request time, so approval
-- would arrive after the item was collected — and a voucher with no lifetime cannot
-- be expired, which is what the refund path keys off.
DO $$ BEGIN
    ALTER TABLE "Reward" ADD CONSTRAINT "Reward_instant_voucher_is_coherent"
        CHECK (
            "fulfillmentType" <> 'INSTANT_VOUCHER'
            OR (NOT "requiresApproval" AND "voucherTtlMinutes" IS NOT NULL)
        );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Every storefront read filters on active + category + cost, and the admin list
-- orders by vendor. Partial, because the inactive rows are dead weight in a hot path.
CREATE INDEX IF NOT EXISTS "Reward_storefront_idx"
    ON "Reward"("category", "sortOrder", "cost") WHERE "isActive";
