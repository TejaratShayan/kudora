-- Feature 2 (M6): where an avatar comes from.
--
-- `hasDirectoryPhoto` has always been the AD-side FACT — "this account has a
-- thumbnailPhoto". It is not a resolution rule, and using it as one breaks the
-- moment somebody uploads their own: the next sync would see the directory photo,
-- decide it is authoritative, and overwrite a picture the person chose.
--
-- `avatarSource` is the rule. Sync may write an avatar only when it is not UPLOAD.
-- That constraint holds today by omission — `user-provisioning.service.ts` never
-- writes `avatarUrl` at all — which is exactly the kind of accidental correctness
-- that regresses silently the first time AD photo sync is added. Now it is explicit
-- and has a test.

-- CreateEnum
DO $$ BEGIN
    CREATE TYPE "AvatarSource" AS ENUM ('NONE', 'DIRECTORY', 'UPLOAD');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AlterTable
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "avatarSource" "AvatarSource" NOT NULL DEFAULT 'NONE';
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "avatarUpdatedAt" TIMESTAMPTZ(3);

-- Backfill from what the rows already say. Anyone with a URL today got it from the
-- directory: there was no upload path before this migration.
UPDATE "User"
SET "avatarSource" = 'DIRECTORY'
WHERE "avatarUrl" IS NOT NULL AND "avatarSource" = 'NONE';

-- The two must agree. A row claiming an avatar source with no URL to show renders
-- as a broken image, which reads as a bug in the product rather than in the data.
DO $$ BEGIN
    ALTER TABLE "User"
        ADD CONSTRAINT "User_avatar_source_has_url"
        CHECK ("avatarSource" = 'NONE' OR "avatarUrl" IS NOT NULL);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
