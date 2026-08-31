-- The squad or team inside a department.
--
-- LOCAL ONLY. Nothing in the directory feeds this column: AD models teams as
-- groups (B2B-Squad, Core-Squad, SME-Squad) and Kudora reads `memberOf` for
-- roles, never for structure. So unlike `departmentId` there is no directory
-- value to be overwritten on every login, and therefore no override column
-- beside it — an administrator sets this and it stays set.
--
-- If it ever gains a directory source it needs `departmentIdOverride`'s
-- treatment: a separate column provisioning never writes.
--
-- ── Written by hand, like the last one ───────────────────────────────────────
--
-- `prisma migrate dev` again refused to generate without resetting the
-- database, because it reads the full-text GIN and trigram indexes as drift —
-- the schema cannot express either, so every migration proposes dropping them.
-- The generated file would also have carried an ALTER that Postgres rejects
-- outright on the `messageTsv` generated column. This is the one statement the
-- change actually needs.
ALTER TABLE "User" ADD COLUMN "team" VARCHAR(120);

-- Partial: most rows have no team, and the only query is "the teams already in
-- use", which the admin screen offers as suggestions.
CREATE INDEX "User_team_idx" ON "User" ("team") WHERE "team" IS NOT NULL;
