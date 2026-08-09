import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

import { API_ROOT, REPO_ROOT, databaseName, testDatabaseUrl } from './env.js';

/**
 * Brings `kudora_test` up to the current migration state, once, before any test
 * runs.
 *
 * `prisma migrate deploy` (never `migrate dev`, never `migrate reset`) with
 * DATABASE_URL overridden to TEST_DATABASE_URL. `deploy` is the right verb for
 * three reasons: it applies the committed migration files verbatim rather than
 * diffing the schema, it never touches the shadow database, and it never drops
 * anything — so the hand-edited raw SQL (generated tsvector column, CHECK
 * constraints, the append-only trigger) lands exactly as reviewed.
 *
 * Note that this depends on `.env` NOT overriding an already-set DATABASE_URL:
 * prisma.config.ts calls dotenv's `config()`, which by default leaves existing
 * process env alone. The assertion after the run proves we hit the right database
 * rather than trusting that behaviour.
 */
export default async function setup(): Promise<void> {
  const url = testDatabaseUrl();
  const name = databaseName(url);

  const prismaBin = [
    resolve(API_ROOT, 'node_modules/.bin/prisma'),
    resolve(REPO_ROOT, 'node_modules/.bin/prisma'),
  ].find((p) => existsSync(p));

  if (!prismaBin) {
    throw new Error(
      'Cannot find the prisma CLI in node_modules/.bin. Run `pnpm install` at the ' +
        'repo root first.',
    );
  }

  process.stdout.write(`\n[test-db] migrating ${name} …\n`);

  try {
    execFileSync(prismaBin, ['migrate', 'deploy'], {
      cwd: API_ROOT,
      env: { ...process.env, DATABASE_URL: url },
      stdio: 'pipe',
      encoding: 'utf8',
    });
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string };
    // `cause` matters here more than usual: this runs before any test, and the
    // original spawn error carries the exit code the summary line does not.
    throw new Error(
      `prisma migrate deploy failed against ${name}:\n${err.stdout ?? ''}\n${err.stderr ?? ''}`,
      { cause: e },
    );
  }

  await assertSchemaIsReal(url, name);

  process.stdout.write(`[test-db] ${name} ready\n`);
}

/**
 * A migration run that "succeeds" against the wrong database, or against a
 * database where the raw-SQL objects were dropped, would make every integrity test
 * below vacuously pass. Check the load-bearing objects exist before trusting them.
 */
async function assertSchemaIsReal(url: string, name: string): Promise<void> {
  const { PrismaPg } = await import('@prisma/adapter-pg');
  const { PrismaClient } = await import('../../src/generated/prisma/client.js');

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  try {
    const dbRows = await prisma.$queryRawUnsafe<{ db: string }[]>(
      'SELECT current_database() AS db',
    );
    const db = dbRows[0]?.db;
    if (db !== name) {
      throw new Error(`connected to "${db}" but TEST_DATABASE_URL names "${name}"`);
    }

    const required: [string, string][] = [
      ['append-only UPDATE trigger', `SELECT 1 FROM pg_trigger WHERE tgname = 'LedgerEntry_no_update'`],
      ['append-only DELETE trigger', `SELECT 1 FROM pg_trigger WHERE tgname = 'LedgerEntry_no_delete'`],
      [
        "append-only TRUNCATE guard, armed as ENABLE ALWAYS ('A')",
        `SELECT 1 FROM pg_trigger WHERE tgname = 'LedgerEntry_no_truncate' AND tgenabled = 'A'`,
      ],
      [
        'generated messageTsv column',
        `SELECT 1 FROM information_schema.columns
           WHERE table_name = 'Recognition' AND column_name = 'messageTsv'
             AND is_generated = 'ALWAYS'`,
      ],
      [
        'ledger delta CHECK',
        `SELECT 1 FROM pg_constraint WHERE conname = 'LedgerEntry_delta_meaningful'`,
      ],
    ];

    for (const [label, sql] of required) {
      const rows = await prisma.$queryRawUnsafe<unknown[]>(sql);
      if (rows.length === 0) {
        throw new Error(
          `${name} is missing the ${label}. The migrations did not fully apply, and every ` +
            'integrity test would pass for the wrong reason.',
        );
      }
    }
  } finally {
    await prisma.$disconnect();
  }
}
