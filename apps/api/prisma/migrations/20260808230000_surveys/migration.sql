-- Feature 9 (M4 + M5): surveys, and the achievements they feed.
--
-- ── THE PRIVACY MODEL IS THE DESIGN ──────────────────────────────────────────
--
-- Responses are PSEUDONYMOUS, not anonymous, and that is disclosed rather than
-- fudged. `SurveyResponse.responderId` exists because without it we cannot stop one
-- person voting fifty times, cannot award a participation achievement, and cannot
-- let somebody change their mind. Storing that column while calling the survey
-- "anonymous" would be a lie told to 72 colleagues about the one thing they will
-- actually care about here.
--
-- What protects them instead, all of it enforced rather than promised:
--   1. No endpoint ever joins SurveyResponse to User (guarded by a source-reading
--      test, not by convention).
--   2. Admins read SurveyAggregate only. There is no per-response API surface.
--   3. k-anonymity: an aggregate below the survey's floor is withheld ENTIRELY —
--      not rounded, not "fewer than 5", because in a team of six that still names
--      people.
--   4. `submittedAt` is truncated to the hour. A precise timestamp plus a small team
--      re-identifies: "the one that arrived at 14:03:22" is one person if you know
--      who was in a meeting.
--
-- Written up as ADR-0005.

-- CreateEnum
DO $$ BEGIN
    CREATE TYPE "SurveyCadence" AS ENUM ('ONE_OFF', 'MONTHLY', 'QUARTERLY', 'ANNUAL');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE "SurveyStatus" AS ENUM ('DRAFT', 'OPEN', 'CLOSED', 'SCORED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE "SurveyQuestionType" AS ENUM
        ('SCALE', 'SINGLE_CHOICE', 'MULTI_CHOICE', 'TEXT', 'PEER_NOMINATION');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "Survey" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "slug" TEXT NOT NULL,
    "title" JSONB NOT NULL,
    "description" JSONB NOT NULL,
    "cadence" "SurveyCadence" NOT NULL DEFAULT 'ONE_OFF',
    "status" "SurveyStatus" NOT NULL DEFAULT 'DRAFT',
    "opensAt" TIMESTAMPTZ(3) NOT NULL,
    "closesAt" TIMESTAMPTZ(3) NOT NULL,
    "audience" JSONB NOT NULL DEFAULT '{}',
    "minResponsesToReveal" INTEGER NOT NULL DEFAULT 5,
    "seasonId" UUID,
    "createdBy" UUID NOT NULL,
    "scoredAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Survey_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "Survey_slug_key" ON "Survey"("slug");
CREATE INDEX IF NOT EXISTS "Survey_status_opensAt_idx" ON "Survey"("status", "opensAt");

-- A survey that closes before it opens can never be answered, and nothing else in
-- the system would notice: it would simply sit there collecting no responses.
DO $$ BEGIN
    ALTER TABLE "Survey" ADD CONSTRAINT "Survey_window_is_ordered" CHECK ("closesAt" > "opensAt");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- A floor of 1 is not k-anonymity, it is a single response wearing a percentage.
-- 2 is the lowest number that can honestly be called an aggregate.
DO $$ BEGIN
    ALTER TABLE "Survey"
        ADD CONSTRAINT "Survey_reveal_floor_is_meaningful"
        CHECK ("minResponsesToReveal" >= 2);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "SurveyQuestion" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "surveyId" UUID NOT NULL,
    "kind" "SurveyQuestionType" NOT NULL,
    "prompt" JSONB NOT NULL,
    "options" JSONB,
    "required" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "SurveyQuestion_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "SurveyQuestion_surveyId_sortOrder_idx"
    ON "SurveyQuestion"("surveyId", "sortOrder");

CREATE TABLE IF NOT EXISTS "SurveyResponse" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "surveyId" UUID NOT NULL,
    "responderId" UUID NOT NULL,
    "submittedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "SurveyResponse_pkey" PRIMARY KEY ("id")
);

-- ONE VOTE PER PERSON. The entire justification for storing responderId at all.
CREATE UNIQUE INDEX IF NOT EXISTS "SurveyResponse_surveyId_responderId_key"
    ON "SurveyResponse"("surveyId", "responderId");

CREATE TABLE IF NOT EXISTS "SurveyAnswer" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "responseId" UUID NOT NULL,
    "questionId" UUID NOT NULL,
    "valueInt" INTEGER,
    "valueText" TEXT,
    "subjectUserId" UUID,

    CONSTRAINT "SurveyAnswer_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "SurveyAnswer_questionId_idx" ON "SurveyAnswer"("questionId");
CREATE INDEX IF NOT EXISTS "SurveyAnswer_subjectUserId_idx" ON "SurveyAnswer"("subjectUserId");

-- An answer with nothing in it is not an answer. Catches a client that posts an
-- empty object for a question the person skipped, which would otherwise inflate
-- the response count that k-anonymity depends on.
DO $$ BEGIN
    ALTER TABLE "SurveyAnswer"
        ADD CONSTRAINT "SurveyAnswer_has_a_value"
        CHECK ("valueInt" IS NOT NULL OR "valueText" IS NOT NULL OR "subjectUserId" IS NOT NULL);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "SurveyAggregate" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "surveyId" UUID NOT NULL,
    "questionId" UUID NOT NULL,
    "bucket" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "score" INTEGER,
    "computedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SurveyAggregate_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "SurveyAggregate_questionId_bucket_key"
    ON "SurveyAggregate"("questionId", "bucket");
CREATE INDEX IF NOT EXISTS "SurveyAggregate_surveyId_idx" ON "SurveyAggregate"("surveyId");

-- AddForeignKey
DO $$ BEGIN
    ALTER TABLE "SurveyQuestion" ADD CONSTRAINT "SurveyQuestion_surveyId_fkey"
        FOREIGN KEY ("surveyId") REFERENCES "Survey"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "SurveyResponse" ADD CONSTRAINT "SurveyResponse_surveyId_fkey"
        FOREIGN KEY ("surveyId") REFERENCES "Survey"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- CASCADE from User: somebody who leaves takes their responses with them. That is
-- the correct reading of a pseudonymous response — it was never company property,
-- and the aggregates were computed before they left.
DO $$ BEGIN
    ALTER TABLE "SurveyResponse" ADD CONSTRAINT "SurveyResponse_responderId_fkey"
        FOREIGN KEY ("responderId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "SurveyAnswer" ADD CONSTRAINT "SurveyAnswer_responseId_fkey"
        FOREIGN KEY ("responseId") REFERENCES "SurveyResponse"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "SurveyAnswer" ADD CONSTRAINT "SurveyAnswer_questionId_fkey"
        FOREIGN KEY ("questionId") REFERENCES "SurveyQuestion"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- SET NULL, not CASCADE: a nomination of somebody who has since left is still a
-- real data point about the person who made it, and deleting it would silently
-- change a historical aggregate.
DO $$ BEGIN
    ALTER TABLE "SurveyAnswer" ADD CONSTRAINT "SurveyAnswer_subjectUserId_fkey"
        FOREIGN KEY ("subjectUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "SurveyAggregate" ADD CONSTRAINT "SurveyAggregate_surveyId_fkey"
        FOREIGN KEY ("surveyId") REFERENCES "Survey"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "SurveyAggregate" ADD CONSTRAINT "SurveyAggregate_questionId_fkey"
        FOREIGN KEY ("questionId") REFERENCES "SurveyQuestion"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- M5: achievement criteria need no new table. `Badge.criteria` gains the kinds
-- SURVEY_TOP_RATED, SURVEY_PARTICIPATION and SURVEY_SCORE_THRESHOLD, plus an
-- optional `rewardKudos`, awarded through the existing ACHIEVEMENT_AWARD ledger type
-- and anchored by the existing SystemGrant unique constraint. Extending the criteria
-- object rather than building a parallel system was the instruction, and it means
-- the awarding path is the one already proven by the celebration tests.
