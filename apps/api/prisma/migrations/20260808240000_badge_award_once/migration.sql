-- Close a double-award hole in UserBadge, found by re-running the survey scorer.
--
-- `@@unique([userId, badgeId, seasonId])` reads as "one award per badge per season",
-- and it is not: Postgres treats NULLs as DISTINCT in a unique index, so a badge with
-- no season — which is every survey-derived badge on a survey with no season, and
-- every company-wide badge — collides with nothing. Scoring the same survey twice
-- awarded 24 badges, then 24 more. Observed against the running API, not theorised:
-- 48 rows where there should have been 24.
--
-- This is the SECOND time this exact trap has appeared in this schema (see
-- `AllowanceRule_role_only_key` in 20260808180000). Same cause, same fix, and worth
-- writing down twice: Prisma's `@@unique` over a nullable column does not mean what
-- its name suggests, anywhere, and the service's P2002 catch is only a guarantee if
-- something actually raises P2002.
--
-- It had not paid out real Kudos only because no seeded badge carries `rewardKudos`.
-- One that did would have minted money on every re-run of a job whose own
-- documentation calls it safe to re-run.

CREATE UNIQUE INDEX IF NOT EXISTS "UserBadge_no_season_once"
    ON "UserBadge"("userId", "badgeId") WHERE "seasonId" IS NULL;
