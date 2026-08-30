-- Admin correction of a person's department.
--
-- `departmentId` is rewritten by user-provisioning on every login and every
-- directory sync, from AD's free-text `department` attribute. Editing it
-- directly is undone the next time the person signs in — the same bug the
-- birthday and joining-date overrides already exist to avoid, so this takes the
-- same shape: a separate column that sync never writes.
--
-- Effective department is `departmentIdOverride ?? departmentId`. NULL means
-- "no correction", not "no department".
--
-- ── WHAT WAS REMOVED FROM THE GENERATED MIGRATION, AND WHY ────────────────────
--
-- `prisma migrate dev` also emitted three statements that have nothing to do
-- with this change and would have destroyed working objects it does not model:
--
--   DROP INDEX "Recognition_messageTsv_idx";        -- the full-text GIN index
--   DROP INDEX "User_displayName_trgm_idx";         -- the trigram search index
--   ALTER TABLE "Recognition"
--     ALTER COLUMN "messageTsv" DROP DEFAULT;       -- a GENERATED column
--
-- Prisma proposes these on every migration because the schema cannot express a
-- generated column or a GIN index, so it reads them as drift. The third one does
-- not even apply — Postgres rejects it: "column messageTsv is a generated
-- column". Search would simply have stopped working.
ALTER TABLE "User" ADD COLUMN "departmentIdOverride" UUID;

ALTER TABLE "User" ADD CONSTRAINT "User_departmentIdOverride_fkey"
  FOREIGN KEY ("departmentIdOverride") REFERENCES "Department"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- Only corrected rows are ever looked up this way, and they are a small minority.
CREATE INDEX "User_departmentIdOverride_idx" ON "User" ("departmentIdOverride")
  WHERE "departmentIdOverride" IS NOT NULL;
