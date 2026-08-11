-- Supplier settlement: a café earns the coins its vouchers are burned for, and
-- converts them back into money through an admin-approved payout.
--
-- `prisma migrate diff` again proposed DROP INDEX on "Recognition_messageTsv_idx"
-- and "User_displayName_trgm_idx" plus dropping the messageTsv default — the
-- raw-SQL objects Prisma cannot see. Deleted by hand, per scripts/check-migrations.mjs.

-- CreateEnum
CREATE TYPE "VendorLedgerType" AS ENUM ('SALE', 'PAYOUT_HOLD', 'PAYOUT', 'PAYOUT_REFUND', 'ADJUST');

-- CreateEnum
CREATE TYPE "PayoutStatus" AS ENUM ('REQUESTED', 'APPROVED', 'PAID', 'REJECTED', 'CANCELLED');

-- AlterTable
ALTER TABLE "Vendor" ADD COLUMN     "bankAccountHolder" VARCHAR(120),
ADD COLUMN     "bankIban" VARCHAR(26),
ADD COLUMN     "bankName" VARCHAR(80),
ADD COLUMN     "coinBalance" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "heldBalance" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "VendorOperator" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "vendorId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorOperator_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorLedgerEntry" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "vendorId" UUID NOT NULL,
    "type" "VendorLedgerType" NOT NULL,
    "delta" INTEGER NOT NULL,
    "balanceAfter" INTEGER NOT NULL,
    "refType" VARCHAR(32),
    "refId" UUID,
    "note" VARCHAR(500),
    "actorId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorLedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorPayout" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "vendorId" UUID NOT NULL,
    "status" "PayoutStatus" NOT NULL DEFAULT 'REQUESTED',
    "coins" INTEGER NOT NULL,
    "rateTomanPerKudo" INTEGER NOT NULL,
    "amountToman" INTEGER NOT NULL,
    "bankAccountHolder" VARCHAR(120),
    "bankIban" VARCHAR(26),
    "requestedById" UUID NOT NULL,
    "decidedById" UUID,
    "decisionNote" VARCHAR(500),
    "paymentReference" VARCHAR(120),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMPTZ(3),
    "paidAt" TIMESTAMPTZ(3),
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "VendorPayout_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "VendorOperator_userId_idx" ON "VendorOperator"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorOperator_vendorId_userId_key" ON "VendorOperator"("vendorId", "userId");

-- CreateIndex
CREATE INDEX "VendorLedgerEntry_vendorId_createdAt_idx" ON "VendorLedgerEntry"("vendorId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "VendorPayout_status_createdAt_idx" ON "VendorPayout"("status", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "VendorPayout_vendorId_createdAt_idx" ON "VendorPayout"("vendorId", "createdAt" DESC);

-- AddForeignKey
ALTER TABLE "VendorOperator" ADD CONSTRAINT "VendorOperator_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorOperator" ADD CONSTRAINT "VendorOperator_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorLedgerEntry" ADD CONSTRAINT "VendorLedgerEntry_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorPayout" ADD CONSTRAINT "VendorPayout_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Vendor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorPayout" ADD CONSTRAINT "VendorPayout_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorPayout" ADD CONSTRAINT "VendorPayout_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ─────────────────────────────────────────────────────────────────────────────
-- Integrity that Prisma cannot express
-- ─────────────────────────────────────────────────────────────────────────────

-- Balances are net of open holds, exactly like Wallet.earnedBalance: PAYOUT_HOLD
-- posts a negative delta, so "coinBalance" already excludes reserved coins and
-- "heldBalance" is a display counter. Neither may go negative — a supplier owed
-- minus fifty coffees is a bug that must not be storable.
ALTER TABLE "Vendor"
  ADD CONSTRAINT "Vendor_coinBalance_non_negative" CHECK ("coinBalance" >= 0),
  ADD CONSTRAINT "Vendor_heldBalance_non_negative" CHECK ("heldBalance" >= 0);

-- A payout for zero or negative coins is not a payout, and the frozen rate and
-- amount must be real numbers because they are what somebody gets paid.
ALTER TABLE "VendorPayout"
  ADD CONSTRAINT "VendorPayout_coins_positive" CHECK ("coins" > 0),
  ADD CONSTRAINT "VendorPayout_rate_non_negative" CHECK ("rateTomanPerKudo" >= 0),
  ADD CONSTRAINT "VendorPayout_amount_non_negative" CHECK ("amountToman" >= 0);

-- Sheba is IR + 24 digits. The mod-97 checksum is enforced in application code
-- (isValidSheba in @kudora/shared); the shape is enforced here so a direct INSERT
-- cannot store something that is not even an account number.
ALTER TABLE "Vendor"
  ADD CONSTRAINT "Vendor_bankIban_shape" CHECK ("bankIban" IS NULL OR "bankIban" ~ '^IR[0-9]{24}$');

-- ─────────────────────────────────────────────────────────────────────────────
-- The vendor ledger is append-only, on the same terms as LedgerEntry (ADR-0001)
--
-- This is the record of what the company owes a supplier and what it has paid.
-- If it can be edited, it is not evidence — and unlike the employee ledger, this
-- one is settled in real money.
--
-- ENABLE ALWAYS, not a plain trigger: an ordinary trigger (tgenabled = 'O') is
-- skipped whenever session_replication_role is 'replica', which any role that can
-- set that GUC could use to rewrite history. That was a real finding against the
-- employee ledger (see 20260808130000) and is not being reintroduced here.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION "kudora_vendor_ledger_append_only"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION
    'VendorLedgerEntry is append-only: % on entry % is not permitted. '
    'Post a compensating entry (PAYOUT_REFUND / ADJUST) instead.',
    TG_OP, COALESCE(OLD."id"::text, '?')
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER "VendorLedgerEntry_no_update"
  BEFORE UPDATE ON "VendorLedgerEntry"
  FOR EACH ROW EXECUTE FUNCTION "kudora_vendor_ledger_append_only"();
ALTER TABLE "VendorLedgerEntry" ENABLE ALWAYS TRIGGER "VendorLedgerEntry_no_update";

CREATE TRIGGER "VendorLedgerEntry_no_delete"
  BEFORE DELETE ON "VendorLedgerEntry"
  FOR EACH ROW EXECUTE FUNCTION "kudora_vendor_ledger_append_only"();
ALTER TABLE "VendorLedgerEntry" ENABLE ALWAYS TRIGGER "VendorLedgerEntry_no_delete";

-- Row triggers never see TRUNCATE, so it needs a statement-level guard of its own.
CREATE OR REPLACE FUNCTION "kudora_vendor_ledger_no_truncate"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION
    'VendorLedgerEntry is append-only: TRUNCATE is not permitted. '
    'To rebuild a development database use `prisma migrate reset`.'
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER "VendorLedgerEntry_no_truncate"
  BEFORE TRUNCATE ON "VendorLedgerEntry"
  FOR EACH STATEMENT EXECUTE FUNCTION "kudora_vendor_ledger_no_truncate"();
ALTER TABLE "VendorLedgerEntry" ENABLE ALWAYS TRIGGER "VendorLedgerEntry_no_truncate";
