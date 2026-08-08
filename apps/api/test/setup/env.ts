import { resolve } from 'node:path';

import { config as loadEnv } from 'dotenv';

/**
 * Prisma 7 does not auto-load `.env`, and neither does Vitest. The repo keeps a
 * single `.env` at the monorepo root, so every entry point that needs a connection
 * string has to load it explicitly — the same reason `prisma/seed.ts` does.
 *
 * Vitest's globalSetup runs in a different process from the test workers, so
 * exporting the URL from there would not reach the tests. Both import this.
 */
export const REPO_ROOT = resolve(import.meta.dirname, '../../../..');
export const API_ROOT = resolve(import.meta.dirname, '../..');

loadEnv({ path: resolve(REPO_ROOT, '.env') });

/**
 * Resolves the URL of the database the tests are allowed to destroy.
 *
 * This function is deliberately paranoid. Every test run TRUNCATEs every table,
 * and the seeded dev database (`kudora`) sits on the same Postgres instance on the
 * same port with the same credentials — one typo in `.env` and a test run silently
 * deletes a colleague's fixtures. So the guard is not "is TEST_DATABASE_URL set"
 * but "is TEST_DATABASE_URL provably NOT the dev or shadow database".
 */
export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error(
      'TEST_DATABASE_URL is not set. Expected it in the repo-root .env, pointing at ' +
        'the kudora_test database (never at kudora).',
    );
  }

  const name = databaseName(url);

  if (!name.endsWith('_test')) {
    throw new Error(
      `Refusing to run: TEST_DATABASE_URL points at database "${name}", whose name does ` +
        'not end in "_test". The suite TRUNCATEs every table, so it only ever runs ' +
        'against a database that is unambiguously disposable.',
    );
  }

  for (const [label, other] of [
    ['DATABASE_URL (the seeded dev database)', process.env.DATABASE_URL],
    ["SHADOW_DATABASE_URL (Prisma's)", process.env.SHADOW_DATABASE_URL],
  ] as const) {
    if (other && databaseName(other) === name) {
      throw new Error(
        `Refusing to run: TEST_DATABASE_URL and ${label} both resolve to database ` +
          `"${name}". The suite would destroy it.`,
      );
    }
  }

  return url;
}

/** Database name from a postgres:// URL, without the query string. */
export function databaseName(url: string): string {
  try {
    return new URL(url).pathname.replace(/^\//, '');
  } catch {
    throw new Error(`Not a parseable database URL: ${url}`);
  }
}
