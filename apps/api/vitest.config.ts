import { resolve } from 'node:path';

import { defineConfig } from 'vitest/config';

const HERE = import.meta.dirname;


/**
 * Vitest configuration for the API's integration suite.
 *
 * These tests are NOT unit tests with a fake database. Every invariant they assert
 * is enforced by PostgreSQL itself — CHECK constraints, an append-only trigger, a
 * generated tsvector column, timestamptz semantics, uuidv7 ordering — so a mock
 * would prove nothing. They run against the real `kudora_test` database.
 *
 * ── ISOLATION STRATEGY: TRUNCATE, not transaction rollback ───────────────────
 *
 * The obvious pattern (open a transaction per test, roll it back afterwards) is
 * unusable here for two independent reasons:
 *
 *   1. The café double-spend test must run TWO GENUINELY CONCURRENT transactions
 *      racing for the same voucher row. Inside a single wrapping transaction the
 *      two "concurrent" statements would either be serialised on one connection or
 *      be invisible to each other, so the test would pass without ever exercising
 *      the conditional `UPDATE ... WHERE "redeemedAt" IS NULL` that is the actual
 *      guard. A test that cannot fail is worse than no test.
 *
 *   2. Several assertions are about what Postgres does at COMMIT time (deferred
 *      work, `now()` semantics, uuidv7 monotonicity across statements). Wrapping
 *      everything in a never-committed transaction changes what is being measured.
 *
 * And plain `DELETE` is not an option either: the append-only triggers on
 * `LedgerEntry` raise on every DELETE, by design (ADR-0001). Since the
 * append-only hardening migration, `TRUNCATE` raises too — a statement-level
 * `BEFORE TRUNCATE ... ENABLE ALWAYS` guard closed that hole, correctly.
 *
 * So the teardown disables ONLY that TRUNCATE guard, truncates, and re-enables it,
 * all inside a single transaction (Postgres DDL is transactional, so a crash mid-
 * hook rolls the disable back with it). A post-condition re-reads
 * `pg_trigger.tgenabled` and refuses to continue unless all three guards are back
 * to ENABLE ALWAYS — otherwise the suite could run against an unprotected ledger
 * and cheerfully report that append-only works. See test/setup/db.ts.
 *
 * The result: `TRUNCATE <every table> RESTART IDENTITY CASCADE` before each test
 * (test/setup/per-test.ts). Cheap on an empty database, total, and it leaves the
 * schema — constraints, generated columns, the triggers themselves — untouched.
 *
 * ── SINGLE PROCESS ───────────────────────────────────────────────────────────
 *
 * One shared database plus a global TRUNCATE means two test files must never run
 * at the same time, or file A wipes file B's fixtures mid-test. A single fork
 * (`maxWorkers: 1`) plus `fileParallelism: false` makes the whole suite strictly
 * sequential. This costs wall-clock time and buys determinism; do not "optimise"
 * it without giving every test file its own database first.
 */
export default defineConfig({
  test: {
    root: HERE,
    include: ['test/**/*.test.ts'],
    globalSetup: [resolve(HERE, 'test/setup/global-setup.ts')],
    setupFiles: [resolve(HERE, 'test/setup/per-test.ts')],
    environment: 'node',

    // See "SINGLE PROCESS" above. Vitest 4 moved the old
    // `poolOptions.forks.singleFork` to top-level worker limits. All of these are
    // required: one worker alone still lets Vitest interleave files.
    pool: 'forks',
    minWorkers: 1,
    maxWorkers: 1,
    fileParallelism: false,
    sequence: { concurrent: false },

    // Migrating a fresh database in globalSetup is slow the first time.
    hookTimeout: 120_000,
    testTimeout: 30_000,

    reporters: ['default'],
  },
});
