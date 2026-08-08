# ADR-0001: The ledger is the source of truth, and it is append-only

Status: **accepted** (2026-08-05)

## Context

Kudora moves an internal currency. Two balances per person (a giving allowance that
expires monthly, and an earned balance that does not), redemptions that hold coins
before spending them, admin adjustments, and multiplier top-ups funded by a company
pool. Every one of these is a place where a balance can silently drift from reality.

Storing balances as mutable integers is the obvious design and the wrong one: once a
balance is wrong there is no way to discover when or why, and no way to repair it
except by guessing.

## Decision

`LedgerEntry` is an append-only journal and the single source of truth. Wallet
balances are derived caches, reconciled nightly with an alert on any drift.

Three things make this real rather than aspirational:

1. **A database trigger blocks `UPDATE`, `DELETE` and `TRUNCATE` on `LedgerEntry`.**
   `REVOKE` is insufficient — the application connects as the table owner, and owners
   bypass their own grants.

   **Correction (2026-08-08, security review finding C2).** This ADR previously
   claimed the trigger "applies to every role including superusers". That was wrong,
   and the guarantee was forgeable:

   - Triggers created normally have `tgenabled = 'O'` and are **skipped entirely**
     when `session_replication_role = 'replica'`. The reviewer reproduced
     `UPDATE 1` / `DELETE 1` against the ledger that way, and it was confirmed
     independently before being fixed.
   - Row-level triggers never fire for `TRUNCATE`, which needs no elevated
     privilege at all.

   This mattered more than an ordinary integrity bug: reconciliation compares wallet
   balances *against* the ledger, so a consistent forgery of both reports zero drift.
   The ledger is the only witness, and it could be rewritten silently.

   Fixed in migration `20260808130000_ledger_append_only_hardening`: both triggers are
   now `ENABLE ALWAYS`, plus a `BEFORE TRUNCATE` statement trigger. Verified by
   re-running the exact bypass, which now raises.

   **Still open:** the app connects as a Postgres superuser, which can simply drop the
   triggers. Closing that needs a non-superuser runtime role (`kudora_app`) with
   `UPDATE, DELETE, TRUNCATE` revoked on `LedgerEntry`, while migrations keep running
   as the owner. Tracked as a deployment prerequisite.
2. **Every entry records `balanceAfter`** for its wallet, so the journal can be
   replayed and audited without recomputing from the beginning of time.
3. **A unique constraint on `(userId, type, refType, refId)`** means a retried send
   collides in the database rather than minting coins twice. This is the backstop
   behind the `Idempotency-Key` header.

Corrections are made by posting compensating entries (`REFUND`, `ADMIN_ADJUST`),
never by editing history.

## Consequences

- Re-seeding requires a database reset, because the seed cannot delete its own rows.
  This is a real cost and we accept it.
- Balances must never be written except as the arithmetic result of ledger entries.
  The seed script enforces this on itself and fails loudly if a balance would go
  negative.
- `WalletKind` had to be added to the ledger. The brief's type list does not
  distinguish the two balances, but `SEND` debits giving while `REDEEM` debits
  earned — without it neither balance can be reconciled.
- `REDEEM_HOLD` was added beyond the brief's list. Holding coins at request time is
  the only way requested-but-unapproved coins stop being spendable.
