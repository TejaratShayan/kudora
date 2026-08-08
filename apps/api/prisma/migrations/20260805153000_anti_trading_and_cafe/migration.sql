-- Anti-trading (note 1), admin-editable rewards (note 2), café counter flow (note 3).
--
-- HAND-EDITED, and deliberately IDEMPOTENT.
--
-- Two things forced this. First, `prisma migrate diff` proposed three destructive
-- statements, because Prisma has no knowledge of objects created by raw SQL:
--     DROP INDEX "Recognition_messageTsv_idx"  -- would destroy full-text search
--     DROP INDEX "User_displayName_trgm_idx"   -- would destroy fuzzy people search
--     ALTER COLUMN "messageTsv" DROP DEFAULT   -- invalid on a generated column
-- Second, a failed run of this migration left the enum values and the Reward.slug
-- column committed: ALTER TYPE ... ADD VALUE is not rolled back with the rest, so
-- this migration is NOT atomic and must survive being re-applied.
--
-- Re-generating this file from `migrate diff` without re-applying these edits will
-- break search and will not be re-runnable.

-- AlterEnum
ALTER TYPE "FulfillmentType" ADD VALUE IF NOT EXISTS 'INSTANT_VOUCHER';

-- AlterEnum
ALTER TYPE "LedgerType" ADD VALUE IF NOT EXISTS 'PAIR_CAP_FORFEIT';

-- AlterEnum
ALTER TYPE "RewardCategory" ADD VALUE IF NOT EXISTS 'CAFE';

-- AlterEnum
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'CAFE_OPERATOR';



-- AlterTable
ALTER TABLE "Recognition" ADD COLUMN IF NOT EXISTS "forfeitedAmount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS "spendableAmount" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Redemption" ADD COLUMN IF NOT EXISTS "dayKey" TEXT;

-- AlterTable
ALTER TABLE "Reward" ADD COLUMN IF NOT EXISTS "dailyLimitPerUser" INTEGER,
ADD COLUMN IF NOT EXISTS "slug" TEXT,
ADD COLUMN IF NOT EXISTS "voucherTtlMinutes" INTEGER DEFAULT 15;

-- CreateTable
CREATE TABLE IF NOT EXISTS "RedemptionVoucher" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "redemptionId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "redeemedAt" TIMESTAMP(3),
    "redeemedById" UUID,
    "counterNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RedemptionVoucher_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "PairCredit" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "receiverId" UUID NOT NULL,
    "senderId" UUID NOT NULL,
    "seasonId" UUID NOT NULL,
    "receivedTotal" INTEGER NOT NULL DEFAULT 0,
    "spendableTotal" INTEGER NOT NULL DEFAULT 0,
    "forfeitedTotal" INTEGER NOT NULL DEFAULT 0,
    "recognitionCount" INTEGER NOT NULL DEFAULT 0,
    "firstAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PairCredit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "RedemptionVoucher_redemptionId_key" ON "RedemptionVoucher"("redemptionId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "RedemptionVoucher_code_key" ON "RedemptionVoucher"("code");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RedemptionVoucher_expiresAt_redeemedAt_idx" ON "RedemptionVoucher"("expiresAt", "redeemedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RedemptionVoucher_redeemedById_redeemedAt_idx" ON "RedemptionVoucher"("redeemedById", "redeemedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PairCredit_senderId_receiverId_seasonId_idx" ON "PairCredit"("senderId", "receiverId", "seasonId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PairCredit_seasonId_forfeitedTotal_idx" ON "PairCredit"("seasonId", "forfeitedTotal");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "PairCredit_receiverId_senderId_seasonId_key" ON "PairCredit"("receiverId", "senderId", "seasonId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Redemption_userId_rewardId_dayKey_idx" ON "Redemption"("userId", "rewardId", "dayKey");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "Reward_slug_key" ON "Reward"("slug");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Reward_category_isActive_sortOrder_idx" ON "Reward"("category", "isActive", "sortOrder");

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RedemptionVoucher_redemptionId_fkey') THEN
    ALTER TABLE "RedemptionVoucher" ADD CONSTRAINT "RedemptionVoucher_redemptionId_fkey" FOREIGN KEY ("redemptionId") REFERENCES "Redemption"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'RedemptionVoucher_redeemedById_fkey') THEN
    ALTER TABLE "RedemptionVoucher" ADD CONSTRAINT "RedemptionVoucher_redeemedById_fkey" FOREIGN KEY ("redeemedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PairCredit_receiverId_fkey') THEN
    ALTER TABLE "PairCredit" ADD CONSTRAINT "PairCredit_receiverId_fkey" FOREIGN KEY ("receiverId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PairCredit_senderId_fkey') THEN
    ALTER TABLE "PairCredit" ADD CONSTRAINT "PairCredit_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PairCredit_seasonId_fkey') THEN
    ALTER TABLE "PairCredit" ADD CONSTRAINT "PairCredit_seasonId_fkey" FOREIGN KEY ("seasonId") REFERENCES "Season"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;


-- Backfill Reward.slug before enforcing NOT NULL, so this is safe on a populated
-- catalogue rather than only on an empty one.
--
-- Uses the FULL uuid: an earlier version took the first 12 hex characters, which
-- collided immediately because uuidv7 is time-ordered and rows created together
-- share that prefix.
UPDATE "Reward"
SET "slug" = 'reward-' || replace("id"::text, '-', '')
WHERE "slug" IS NULL;

ALTER TABLE "Reward" ALTER COLUMN "slug" SET NOT NULL;

-- NOTE: no CAFE backfill here. Postgres rejects using an enum value in the same
-- transaction that added it, and there are no CAFE rows yet regardless — the seed
-- inserts café items with requiresApproval = false directly.
