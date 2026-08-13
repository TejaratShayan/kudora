-- Suspension by an administrator, held separately from the directory's own
-- `isActive` so the nightly sync cannot undo it.
--
-- `prisma migrate diff` again proposed dropping "Recognition_messageTsv_idx",
-- "User_displayName_trgm_idx" and the messageTsv default — raw-SQL objects it
-- cannot see. Deleted by hand, per scripts/check-migrations.mjs.

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "suspendedAt" TIMESTAMPTZ(3),
ADD COLUMN     "suspendedById" UUID,
ADD COLUMN     "suspendedReason" VARCHAR(500);

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_suspendedById_fkey" FOREIGN KEY ("suspendedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A suspension without a reason is an unexplained lockout, and the person who
-- has to explain it three weeks later will not remember. The service requires
-- one; this makes it impossible to store otherwise, including by hand.
ALTER TABLE "User"
  ADD CONSTRAINT "User_suspension_is_explained"
  CHECK (
    ("suspendedAt" IS NULL AND "suspendedReason" IS NULL)
    OR ("suspendedAt" IS NOT NULL AND "suspendedReason" IS NOT NULL)
  );

-- Every screen that lists people filters on both columns, so they are indexed
-- together. Partial, because a suspended account is rare and the index only
-- needs to answer "who is available".
CREATE INDEX "User_available_idx" ON "User" ("isActive", "suspendedAt")
  WHERE "isActive" AND "suspendedAt" IS NULL;
