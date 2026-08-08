-- Integrity and search guarantees that cannot be expressed in schema.prisma.
-- Referenced from the comment block at the foot of schema.prisma.

-- ─────────────────────────────────────────────────────────────────────────────
-- 0. Extensions.
--    These MUST live in a migration, not only in the Docker init script.
--    `prisma migrate reset` drops extensions along with the schema, and CI /
--    production databases never run infra/postgres/init at all. Without this the
--    next line fails with: operator class "gin_trgm_ops" does not exist.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Full-text search over recognition messages (§6.4 free-text filter).
--    'simple' config (no stemming, no stopwords) so Persian and English behave
--    identically; an English-stemmed config would silently drop Persian tokens.
-- ─────────────────────────────────────────────────────────────────────────────
ALTER TABLE "Recognition"
  ADD COLUMN "messageTsv" tsvector
  GENERATED ALWAYS AS (to_tsvector('simple', "message")) STORED;

CREATE INDEX "Recognition_messageTsv_idx" ON "Recognition" USING GIN ("messageTsv");

-- Fuzzy recipient search in the composer (§6.1).
CREATE INDEX "User_displayName_trgm_idx" ON "User" USING GIN ("displayName" gin_trgm_ops);

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Coin-integrity CHECK constraints. The service layer enforces these too;
--    these exist so a bug in the service layer cannot corrupt the ledger.
-- ─────────────────────────────────────────────────────────────────────────────
ALTER TABLE "Recognition"
  ADD CONSTRAINT "Recognition_amount_positive" CHECK ("amount" > 0),
  ADD CONSTRAINT "Recognition_bonus_non_negative" CHECK ("bonusAmount" >= 0),
  ADD CONSTRAINT "Recognition_no_self_send" CHECK ("senderId" <> "receiverId");

ALTER TABLE "Wallet"
  ADD CONSTRAINT "Wallet_balances_non_negative" CHECK (
    "givingBalance" >= 0 AND "earnedBalance" >= 0 AND "heldBalance" >= 0
  ),
  -- Spendable = earned - held. Held may never exceed earned, or a redemption
  -- could be approved against coins that do not exist.
  ADD CONSTRAINT "Wallet_held_within_earned" CHECK ("heldBalance" <= "earnedBalance");

-- REDEEM is a zero-delta state transition closing a hold; every other type moves coins.
ALTER TABLE "LedgerEntry"
  ADD CONSTRAINT "LedgerEntry_delta_meaningful" CHECK (
    "delta" <> 0 OR "type" = 'REDEEM'
  );

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Make LedgerEntry genuinely append-only.
--
--    REVOKE alone is not enough: the app connects as the table OWNER, and owners
--    bypass their own grants. A trigger is enforced for every role including the
--    owner and superusers, which is the only way this invariant actually holds.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION "kudora_ledger_append_only"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION
    'LedgerEntry is append-only: % on ledger entry % is not permitted. '
    'Post a compensating entry (REFUND / ADMIN_ADJUST) instead.',
    TG_OP, COALESCE(OLD."id"::text, '?')
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER "LedgerEntry_no_update"
  BEFORE UPDATE ON "LedgerEntry"
  FOR EACH ROW EXECUTE FUNCTION "kudora_ledger_append_only"();

CREATE TRIGGER "LedgerEntry_no_delete"
  BEFORE DELETE ON "LedgerEntry"
  FOR EACH ROW EXECUTE FUNCTION "kudora_ledger_append_only"();
