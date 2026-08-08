-- Feature 8: mark the logins that are not people.
--
-- Found while building the celebrations rail. Two seeded accounts — the café
-- counter and the bootstrap administrator — carry a `joinedAt`, so the celebration
-- job would pay them a work-anniversary grant every year and the wall would announce
-- it. Real Kudos, minted for a shared counter device, with a congratulations card.
--
-- `hideFromLeaderboard` was already true on both and was tempting as a proxy, but it
-- is the wrong concept: it is a PREFERENCE a real employee may set, and reusing it
-- here would mean anyone who opted out of leaderboards silently stopped receiving
-- birthday gifts. Different question, different column.
--
-- The directory sync never writes this. AD service accounts are filtered out before
-- provisioning (ADR-0002 — 43 of the 140 enabled accounts), so the only rows that
-- carry it are the ones created locally.

-- AlterTable
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "isServiceAccount" BOOLEAN NOT NULL DEFAULT false;

-- Backfill for databases seeded before this migration. Matched on the two known
-- local accounts by name rather than on `hideFromLeaderboard`, so a real employee who
-- had opted out of leaderboards is not quietly reclassified as a robot.
UPDATE "User"
SET "isServiceAccount" = true
WHERE "samAccountName" IN ('cafe.counter', 'kudora.admin')
  AND "isServiceAccount" = false;

-- A service account has no allowance, no celebrations and no leaderboard presence.
-- The last of those is already a column, and the two must not disagree.
DO $$ BEGIN
    ALTER TABLE "User"
        ADD CONSTRAINT "User_service_account_is_hidden"
        CHECK (NOT "isServiceAccount" OR "hideFromLeaderboard");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Partial index: every celebration scan and every leaderboard query filters on it,
-- and the true rows are a handful out of seventy-odd.
CREATE INDEX IF NOT EXISTS "User_people_only_idx"
    ON "User"("isActive") WHERE NOT "isServiceAccount";
