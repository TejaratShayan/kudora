import { resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';
import { defineConfig } from 'prisma/config';


// Prisma 7 no longer auto-loads .env — without this, every CLI command fails with
// "Cannot resolve environment variable: DATABASE_URL". The monorepo keeps a single
// .env at the repo root, two levels above this file. There is no .env in a
// container image, and there must not be: this is a no-op there.
loadEnv({ path: resolve(import.meta.dirname, '../../.env') });

/**
 * Read WITHOUT Prisma's `env()` helper, on purpose.
 *
 * `env()` throws the moment the variable is absent, and it does so while the
 * config MODULE is loading — before Prisma has looked at which command was
 * asked for. That made every CLI command require a database, including the two
 * that touch none:
 *
 *   - `prisma generate` in the Docker build, which only reads the schema. There
 *     is no .env in an image and there should not be, so the build died at
 *     "Cannot resolve environment variable: DATABASE_URL" while generating a
 *     client that never needed one.
 *   - `prisma migrate deploy` in the migration image, which has DATABASE_URL
 *     but no SHADOW_DATABASE_URL — a shadow database is a `migrate dev` concept
 *     and is never set in production. That one would not have failed the build
 *     at all; it would have failed the release, inside the migration Job.
 *
 * `datasource` is optional in Prisma's own types — "required for migration /
 * introspection commands" — so leaving it out when there is no URL is the
 * documented shape, not a trick. A migrate command run without one gets
 * Prisma's own error about a missing datasource, which is the error belonging
 * to the command that actually needs it.
 */
const databaseUrl = process.env.DATABASE_URL;
const shadowDatabaseUrl = process.env.SHADOW_DATABASE_URL;

/**
 * Prisma 7 moved datasource connection config out of schema.prisma.
 *
 * This file is CLI-only (migrate / db / studio / generate). The running
 * application does NOT read it — PrismaClient is constructed with a
 * `@prisma/adapter-pg` driver adapter over the pool in prisma.service.ts, so the
 * API validates DATABASE_URL through the Zod env schema at boot (§9) rather than
 * letting Prisma read process.env behind our back.
 *
 * SHADOW_DATABASE_URL matters to `migrate dev` ALONE, because several migrations
 * are hand-written raw SQL (generated tsvector column, CHECK constraints, REVOKE
 * on LedgerEntry) and we want them diffed against a clean shadow database. It is
 * never set in production and `migrate deploy` never wants one — which is why it
 * is optional above, and why the Zod env schema marks it optional too.
 */
export default defineConfig({
  schema: 'prisma/schema.prisma',
  // Required by Prisma 7 to unlock `migrations.initShadowDb` below. It gates
  // external-table support generally; we use only the shadow-DB init hook.
  experimental: {
    externalTables: true,
  },
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
    // Prisma RESETS the shadow database before diffing, which drops every
    // extension the init script installed. Without re-creating them here, any
    // migration referencing pg_trgm fails with:
    //   operator class "gin_trgm_ops" does not exist for access method "gin"
    // even though the extension is present in the real database.
    initShadowDb: `
      CREATE EXTENSION IF NOT EXISTS pg_trgm;
      CREATE EXTENSION IF NOT EXISTS unaccent;
    `,
  },
  // Both keys are conditional and INDEPENDENTLY so: production has the first
  // and never the second, and collapsing them into one check would put the
  // migration image back where it started.
  ...(databaseUrl === undefined || databaseUrl === ''
    ? {}
    : {
        datasource: {
          url: databaseUrl,
          ...(shadowDatabaseUrl === undefined || shadowDatabaseUrl === ''
            ? {}
            : { shadowDatabaseUrl }),
        },
      }),
});
