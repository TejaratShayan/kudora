#!/usr/bin/env node
/**
 * Guards against a trap we hit three times while building the schema.
 *
 * Prisma has no knowledge of database objects created by raw SQL — the generated
 * tsvector column, its GIN index, the pg_trgm index, the append-only triggers. Every
 * `prisma migrate diff` therefore proposes DROPPING them, and pasting that output
 * into a migration silently destroys full-text search and people search.
 *
 * Run in CI. If it fails, the fix is to delete the offending statement from the
 * migration, not to relax this check.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const MIGRATIONS = 'apps/api/prisma/migrations';

/** Objects owned by raw SQL that Prisma must never be allowed to drop. */
const PROTECTED = [
  'Recognition_messageTsv_idx',
  'User_displayName_trgm_idx',
  'LedgerEntry_no_update',
  'LedgerEntry_no_delete',
  'kudora_ledger_append_only',
  // Partial unique indexes closing the NULLs-are-distinct hole in AllowanceRule.
  // Prisma does not know they exist and cannot express them, so a diff would drop
  // them and let two rules of equal specificity coexist again.
  'AllowanceRule_role_only_key',
  'AllowanceRule_department_only_key',
  // Partial index behind every celebration and leaderboard scan. Prisma cannot
  // express the WHERE clause, so a diff would replace it with a full index and
  // quietly change the plan for the queries that run most often.
  'User_people_only_idx',
  // Partial index behind every storefront read. Same reason as above: Prisma cannot
  // express `WHERE "isActive"` and would replace it with a full index.
  'Reward_storefront_idx',
  // Closes the NULL-seasonId double-award hole in UserBadge. Prisma cannot express
  // a partial index, so a diff would drop it and let a re-run award twice again.
  'UserBadge_no_season_once',
  // The supplier settlement ledger, append-only on the same terms as LedgerEntry
  // (ADR-0001) — and unlike that one, settled in real money.
  'VendorLedgerEntry_no_update',
  'VendorLedgerEntry_no_delete',
  'VendorLedgerEntry_no_truncate',
  'kudora_vendor_ledger_append_only',
  // Partial index behind every "who can I send to" query. Prisma cannot express
  // the WHERE clause and would replace it with a full index.
  'User_available_idx',
  // A suspension with no reason is an unexplained lockout.
  'User_suspension_is_explained',
];

/** Statements that are always wrong in this codebase. */
const FORBIDDEN = [
  {
    pattern: /ALTER\s+COLUMN\s+"messageTsv"\s+(DROP|SET)\s+DEFAULT/i,
    why: 'messageTsv is a generated column; Postgres rejects DEFAULT changes on it',
  },
  {
    pattern: /ALTER\s+COLUMN\s+"\w+"\s+SET\s+DATA\s+TYPE\s+TIMESTAMPTZ\(\d\)\s*(,|;)/i,
    why: "timestamptz conversion needs USING \"col\" AT TIME ZONE 'UTC', or stored UTC values shift by the server offset",
  },
];

let failures = 0;
const report = (file, msg) => {
  console.error(`  ✗ ${file}\n    ${msg}`);
  failures++;
};

const dirs = readdirSync(MIGRATIONS).filter((d) => statSync(join(MIGRATIONS, d)).isDirectory());

for (const dir of dirs) {
  const path = join(MIGRATIONS, dir, 'migration.sql');
  let sql;
  try {
    sql = readFileSync(path, 'utf8');
  } catch {
    continue;
  }

  // Strip comments — the migrations document these hazards in prose on purpose.
  const body = sql
    .split('\n')
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n');

  for (const name of PROTECTED) {
    const dropped =
      new RegExp(`DROP\\s+INDEX[^;]*"${name}"`, 'i').test(body) ||
      new RegExp(`DROP\\s+TRIGGER[^;]*"?${name}"?`, 'i').test(body) ||
      new RegExp(`DROP\\s+FUNCTION[^;]*"?${name}"?`, 'i').test(body);
    if (dropped) {
      report(`${dir}/migration.sql`, `drops protected raw-SQL object "${name}"`);
    }
  }

  for (const { pattern, why } of FORBIDDEN) {
    if (pattern.test(body)) report(`${dir}/migration.sql`, why);
  }
}

if (failures > 0) {
  console.error(`\n${failures} migration problem(s) found.`);
  process.exit(1);
}
console.log(`✓ ${dirs.length} migrations checked, no protected objects dropped`);
