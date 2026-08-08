-- Feature 1 (M2): vendors.
--
-- The company café becomes a ROW rather than a special case. It already was not
-- special-cased in code — behaviour comes from `category = CAFE` plus
-- `fulfillmentType = INSTANT_VOUCHER`, and the only mentions of "espresso" outside
-- seed data are a doc comment and a web fixture. This migration makes the supplier
-- an explicit, editable thing, so a second counter or an external gift-card provider
-- is configuration rather than a deploy.
--
-- `Reward.vendorId` is NULLABLE on purpose. Rewards predate vendors, and inventing a
-- supplier for an existing item would put a false fact in the database. The seed
-- attributes the ones we actually know; anything else stays unattributed until an
-- admin says otherwise.
--
-- HAND-EDITED and IDEMPOTENT, as every migration here is: `migrate diff` proposes
-- dropping the raw-SQL GIN indexes and the partial indexes on every run
-- (see scripts/check-migrations.mjs).

-- CreateTable
CREATE TABLE IF NOT EXISTS "Vendor" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "slug" TEXT NOT NULL,
    "name" JSONB NOT NULL,
    "description" JSONB,
    "logoUrl" TEXT,
    "contactEmail" TEXT,
    "contactPhone" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "defaultFulfillmentType" "FulfillmentType",
    "defaultRequiresApproval" BOOLEAN,
    "defaultVoucherTtlMinutes" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Vendor_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "Vendor_slug_key" ON "Vendor"("slug");
CREATE INDEX IF NOT EXISTS "Vendor_isActive_sortOrder_idx" ON "Vendor"("isActive", "sortOrder");

-- Both languages, always. A vendor with one translation renders as a blank filter
-- chip in the other locale, which looks like a bug and is one. Checked here as well
-- as in Zod because the seed and any future import write straight to the table.
DO $$ BEGIN
    ALTER TABLE "Vendor"
        ADD CONSTRAINT "Vendor_name_bilingual"
        CHECK (
            "name" ? 'en' AND "name" ? 'fa'
            AND length(btrim("name"->>'en')) > 0
            AND length(btrim("name"->>'fa')) > 0
        );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- A voucher TTL of zero or a negative would issue codes that are expired on arrival.
-- This is a template value copied onto new rewards, so a bad one here would be
-- copied silently rather than failing loudly.
DO $$ BEGIN
    ALTER TABLE "Vendor"
        ADD CONSTRAINT "Vendor_defaultVoucherTtlMinutes_positive"
        CHECK ("defaultVoucherTtlMinutes" IS NULL OR "defaultVoucherTtlMinutes" > 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AlterTable
ALTER TABLE "Reward" ADD COLUMN IF NOT EXISTS "vendorId" UUID;

-- AddForeignKey
--
-- SET NULL, not CASCADE. Deleting a supplier must never delete the rewards people
-- have already redeemed against: `Redemption.rewardId` is a required FK, so a
-- cascade would either fail loudly at best or take redemption history with it. The
-- reward survives, unattributed, and an admin re-points it.
DO $$ BEGIN
    ALTER TABLE "Reward"
        ADD CONSTRAINT "Reward_vendorId_fkey"
        FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Reward_vendorId_isActive_sortOrder_idx"
    ON "Reward"("vendorId", "isActive", "sortOrder");
