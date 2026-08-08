-- Feature 3 (M3): the missing allowance tier, and an advisory amount on labels.
--
-- ALLOWANCE RESOLUTION becomes user -> role -> department -> company default, which
-- is the order the brief states. Until now the most specific tier a rule could name
-- was (department + role), so an exception for one person had to be encoded as a
-- policy for a group of one. UserAllowanceOverride is that missing tier, kept as its
-- own table rather than a nullable column on AllowanceRule because a policy and an
-- exception are different objects: exceptions carry a mandatory reason, are one per
-- person, and must be listable in full.
--
-- Tag.suggestedAmount is ADVISORY. It pre-fills the composer and is never read on
-- the send path. A label that could set the amount would bypass the allowance and
-- make the per-pair anti-trading cap unenforceable, because that cap is expressed in
-- Kudos received from one colleague per season.
--
-- HAND-EDITED and IDEMPOTENT for the usual reason: `migrate diff` proposes dropping
-- the raw-SQL GIN indexes and rewriting the generated tsvector column every time
-- (see scripts/check-migrations.mjs).

-- CreateTable
CREATE TABLE IF NOT EXISTS "UserAllowanceOverride" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "userId" UUID NOT NULL,
    "amount" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "updatedBy" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "UserAllowanceOverride_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "UserAllowanceOverride_userId_key"
    ON "UserAllowanceOverride"("userId");

-- AddForeignKey
DO $$ BEGIN
    ALTER TABLE "UserAllowanceOverride"
        ADD CONSTRAINT "UserAllowanceOverride_userId_fkey"
        FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- The author is RESTRICT, not CASCADE or SET NULL: deleting the admin who granted an
-- exception must not silently erase the exception, and must not leave it unattributed
-- either. In practice users are deactivated rather than deleted, so this never fires
-- outside a test — which is exactly when you want it to.
DO $$ BEGIN
    ALTER TABLE "UserAllowanceOverride"
        ADD CONSTRAINT "UserAllowanceOverride_updatedBy_fkey"
        FOREIGN KEY ("updatedBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- A zero override is meaningful: it stops someone giving without deactivating their
-- account. A negative one is not representable anywhere downstream — the giving
-- wallet is a non-negative Int — so it is refused at the database, not only in Zod.
DO $$ BEGIN
    ALTER TABLE "UserAllowanceOverride"
        ADD CONSTRAINT "UserAllowanceOverride_amount_non_negative" CHECK ("amount" >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- A reason that is present but empty is the same as no reason at all, and a blank
-- string is what an unvalidated form posts. Trimmed length, so spaces do not pass.
DO $$ BEGIN
    ALTER TABLE "UserAllowanceOverride"
        ADD CONSTRAINT "UserAllowanceOverride_reason_substantial"
        CHECK (length(btrim("reason")) >= 10);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Close a hole in AllowanceRule's uniqueness that only shows up now that an admin
-- can create rules through an API rather than through a seed script.
--
-- `@@unique([departmentId, role])` becomes a plain unique index, and Postgres treats
-- NULLs as DISTINCT: two rules of (NULL, 'TEAM_LEAD') do not collide, nor do two of
-- ('Engineering', NULL). So the resolver could face two active rules of identical
-- specificity and pick whichever the scan returned first — a company-wide allowance
-- deciding itself on row order.
--
-- Partial unique indexes rather than NULLS NOT DISTINCT on the existing one, because
-- that index is Prisma-managed and rewriting it would put every future `migrate diff`
-- in a fight with this migration. These two are raw-SQL objects Prisma does not know
-- about, so they are listed in scripts/check-migrations.mjs alongside the GIN indexes
-- and the append-only triggers.
CREATE UNIQUE INDEX IF NOT EXISTS "AllowanceRule_role_only_key"
    ON "AllowanceRule"("role") WHERE "departmentId" IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "AllowanceRule_department_only_key"
    ON "AllowanceRule"("departmentId") WHERE "role" IS NULL;

-- AlterTable
ALTER TABLE "Tag" ADD COLUMN IF NOT EXISTS "suggestedAmount" INTEGER;

-- Advisory, but still not nonsense: a suggestion of 0 or a negative would pre-fill
-- the composer with a value the send endpoint then rejects.
DO $$ BEGIN
    ALTER TABLE "Tag"
        ADD CONSTRAINT "Tag_suggestedAmount_positive"
        CHECK ("suggestedAmount" IS NULL OR "suggestedAmount" > 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Basis points have always had a documented range in the schema comment and nowhere
-- else. Now that an admin can edit this through an API, the range belongs in the
-- database: 100% to 300%. A multiplier below 1 would mean a label that *costs* the
-- receiver, which is not a product we have.
DO $$ BEGIN
    ALTER TABLE "Tag"
        ADD CONSTRAINT "Tag_multiplierBps_range"
        CHECK ("multiplierBps" >= 10000 AND "multiplierBps" <= 30000);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
