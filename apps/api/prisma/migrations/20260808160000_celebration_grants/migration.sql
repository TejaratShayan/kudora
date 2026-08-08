-- Feature 7: birthday and work-anniversary grants.
--
-- Adds the first COMPANY-FUNDED coin sources. Peer recognition moves coins that
-- already exist in someone's allowance; these create coins from nothing, so they get
-- their own LedgerType values (BIRTHDAY_GRANT, ANNIVERSARY_GRANT, ACHIEVEMENT_AWARD)
-- and credit the EARNED wallet — never the giving allowance, which is spend-only.
--
-- SystemGrant is the idempotency anchor: @@unique(userId, kind, periodKey) means a
-- re-run, a crash mid-job, a double-firing cron or two racing workers collide in the
-- database rather than paying twice. The ledger's own unique index on
-- (userId, type, refType, refId) is an independent second backstop.
--
-- User gains override + provenance columns so an admin's correction to a birthday or
-- start date survives every subsequent directory sync. Sync writes ONLY the
-- `birthday` / `joinedAt` columns; the app reads `COALESCE(override, directory)`.
--
-- HAND-EDITED and IDEMPOTENT, for the usual two reasons: `migrate diff` proposed
-- dropping the raw-SQL GIN indexes and touching the generated tsvector column
-- (see scripts/check-migrations.mjs), and ALTER TYPE ... ADD VALUE does not roll back
-- with a failed migration.

-- CreateEnum
CREATE TYPE "DateSource" AS ENUM ('DIRECTORY', 'ADMIN');

-- CreateEnum
CREATE TYPE "SystemGrantKind" AS ENUM ('BIRTHDAY', 'ANNIVERSARY', 'ACHIEVEMENT');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "LedgerType" ADD VALUE IF NOT EXISTS 'BIRTHDAY_GRANT';
ALTER TYPE "LedgerType" ADD VALUE IF NOT EXISTS 'ANNIVERSARY_GRANT';
ALTER TYPE "LedgerType" ADD VALUE IF NOT EXISTS 'ACHIEVEMENT_AWARD';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'BIRTHDAY';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'ACHIEVEMENT_AWARDED';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'SURVEY_OPEN';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'SURVEY_CLOSING';




-- AlterTable
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "birthdayOverride" DATE,
ADD COLUMN IF NOT EXISTS "birthdaySource" "DateSource" NOT NULL DEFAULT 'DIRECTORY',
ADD COLUMN IF NOT EXISTS "joinedAtOverride" TIMESTAMPTZ(3),
ADD COLUMN IF NOT EXISTS "joinedAtSource" "DateSource" NOT NULL DEFAULT 'DIRECTORY',
ADD COLUMN IF NOT EXISTS "showBirthday" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE IF NOT EXISTS "SystemGrant" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "userId" UUID NOT NULL,
    "kind" "SystemGrantKind" NOT NULL,
    "periodKey" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "yearsOfService" INTEGER,
    "configSnapshot" JSONB,
    "ledgerEntryId" UUID,
    "grantedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SystemGrant_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SystemGrant_kind_grantedAt_idx" ON "SystemGrant"("kind", "grantedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SystemGrant_grantedAt_idx" ON "SystemGrant"("grantedAt");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "SystemGrant_userId_kind_periodKey_key" ON "SystemGrant"("userId", "kind", "periodKey");

-- AddForeignKey
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SystemGrant_userId_fkey') THEN
    ALTER TABLE "SystemGrant" ADD CONSTRAINT "SystemGrant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

