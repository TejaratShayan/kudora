-- Harden the append-only ledger guarantee (security review finding C2).
--
-- THE BUG
-- ADR-0001 claims the trigger "applies to every role including the owner and
-- superusers". That was WRONG, and the review proved it:
--
--   BEGIN;
--   SET session_replication_role = 'replica';
--   UPDATE "LedgerEntry" SET delta = delta + 1000 WHERE ...;  -- UPDATE 1
--   DELETE FROM "LedgerEntry" WHERE ...;                      -- DELETE 1
--
-- Ordinary triggers are created with tgenabled = 'O' ("origin"), which means they
-- are SKIPPED whenever session_replication_role is 'replica'. Any role permitted to
-- set that GUC — which includes the superuser the app currently connects as —
-- could rewrite or erase ledger history.
--
-- This matters more than a normal integrity bug: the nightly reconciliation job
-- compares wallet balances AGAINST the ledger, so a consistent forgery of both
-- reports zero drift. The ledger is the only witness, and it was forgeable.
--
-- TRUNCATE bypassed the guard too, and needs no elevated privilege at all: row
-- triggers do not fire for TRUNCATE.

-- 1. ENABLE ALWAYS makes the triggers fire regardless of session_replication_role.
ALTER TABLE "LedgerEntry" ENABLE ALWAYS TRIGGER "LedgerEntry_no_update";
ALTER TABLE "LedgerEntry" ENABLE ALWAYS TRIGGER "LedgerEntry_no_delete";

-- 2. Close the TRUNCATE hole. This is a statement-level trigger; row-level triggers
--    never see TRUNCATE at all.
CREATE OR REPLACE FUNCTION "kudora_ledger_no_truncate"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION
    'LedgerEntry is append-only: TRUNCATE is not permitted. '
    'To rebuild a development database use `prisma migrate reset`.'
    USING ERRCODE = 'restrict_violation';
END;
$$;

DROP TRIGGER IF EXISTS "LedgerEntry_no_truncate" ON "LedgerEntry";
CREATE TRIGGER "LedgerEntry_no_truncate"
  BEFORE TRUNCATE ON "LedgerEntry"
  FOR EACH STATEMENT EXECUTE FUNCTION "kudora_ledger_no_truncate"();
ALTER TABLE "LedgerEntry" ENABLE ALWAYS TRIGGER "LedgerEntry_no_truncate";

-- 3. NOTE — the remaining gap cannot be closed from inside a migration.
--    The application connects as `kudora`, which is a Postgres SUPERUSER
--    (rolsuper = true). A superuser can still drop the triggers outright.
--    Defence in depth requires a non-superuser runtime role:
--
--      CREATE ROLE kudora_app LOGIN PASSWORD '...' NOSUPERUSER NOCREATEDB NOCREATEROLE;
--      GRANT CONNECT ON DATABASE kudora TO kudora_app;
--      GRANT USAGE ON SCHEMA public TO kudora_app;
--      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO kudora_app;
--      REVOKE UPDATE, DELETE, TRUNCATE ON "LedgerEntry" FROM kudora_app;
--
--    Migrations keep using the owner; the running API must use kudora_app.
--    Tracked as a deployment prerequisite in docs/security-review.md.
