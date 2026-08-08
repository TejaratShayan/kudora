-- Feature 2: where the avatar bytes live.
--
-- Split from 20260808220000 rather than folded into it. That migration had already
-- been applied to the dev database when this table was added, and editing an applied
-- migration is how two environments quietly diverge: `migrate deploy` treats it as
-- done and skips it, so the test database ended up with the columns and without the
-- table. A new file converges both by normal means.

--
-- In the database rather than on disk: at 72 employees with a 2MB cap this is tiny,
-- while a filesystem path would need a shared volume between replicas, its own
-- backup story, and an answer to "what happens when the disk and the database
-- disagree about who has a picture".
--
-- The bytes are stored ALREADY STRIPPED of EXIF/IPTC/text metadata. The write path
-- is the only place that has to get that right; nothing downstream re-checks.
CREATE TABLE IF NOT EXISTS "UserAvatar" (
    "userId" UUID NOT NULL,
    "contentType" TEXT NOT NULL,
    "bytes" BYTEA NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "UserAvatar_pkey" PRIMARY KEY ("userId")
);

DO $$ BEGIN
    ALTER TABLE "UserAvatar"
        ADD CONSTRAINT "UserAvatar_userId_fkey"
        FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Only the two formats the validator accepts. A row claiming image/svg+xml would be
-- served with that type and become stored XSS, so the database refuses to hold one
-- even if the write path is ever bypassed.
DO $$ BEGIN
    ALTER TABLE "UserAvatar"
        ADD CONSTRAINT "UserAvatar_contentType_allowed"
        CHECK ("contentType" IN ('image/png', 'image/jpeg'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Mirrors AVATAR_LIMITS. Belt and braces behind the validator.
DO $$ BEGIN
    ALTER TABLE "UserAvatar"
        ADD CONSTRAINT "UserAvatar_size_sane"
        CHECK ("byteSize" > 0 AND "byteSize" <= 2097152
               AND "width" BETWEEN 64 AND 4096 AND "height" BETWEEN 64 AND 4096);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
