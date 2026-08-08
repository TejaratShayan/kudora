# ADR-0003: uuidv7 primary keys, and integrity enforced in Postgres

Status: **accepted** (2026-08-05)

## Context

Two tables grow without bound and are the hot path for the busiest screens:
`LedgerEntry` (every coin movement, forever) and `Recognition` (the feed, the
explorer, the graph). The recognition explorer must virtualise tens of thousands of
rows with cursor pagination.

Prisma's default `cuid()` produces random-ordered keys. On a B-tree that means every
insert lands on a random page, causing page splits and cache churn precisely on the
tables with the highest insert rate.

## Decision

Use **`uuidv7()`, native to PostgreSQL 18**, for all primary keys.

uuidv7 is time-ordered, so inserts append to the right-hand edge of the index, and
key order approximates creation order — which makes cursor pagination in the
explorer naturally chronological without a secondary sort column.

Additionally, integrity constraints live in the database, not only in the service
layer:

- `CHECK` constraints for coin invariants (positive amounts, no self-send, held
  never exceeding earned)
- an append-only trigger on `LedgerEntry` (see ADR-0001)
- a `STORED` generated `tsvector` column with the `simple` configuration for message
  search — `simple` because an English-stemmed configuration silently drops Persian
  tokens, and this deployment is Persian-first

## Consequences

- Extension creation (`pg_trgm`, `unaccent`) must live **in a migration**, not only
  in the Docker init script. `prisma migrate reset` drops extensions, and CI and
  production never run the init script at all. This was a real failure we hit.
- Prisma's shadow database is reset before diffing, which also drops extensions, so
  `migrations.initShadowDb` is required in `prisma.config.ts` (which in turn needs
  `experimental.externalTables`).
- Rejected: Prisma's `fullTextSearch` preview feature. A generated column with the
  `simple` config treats Persian and English identically; the `search` operator does
  not.
