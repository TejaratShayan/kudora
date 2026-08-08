import { resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';
import { defineConfig, env } from 'prisma/config';

// Prisma 7 no longer auto-loads .env — without this, every CLI command fails with
// "Cannot resolve environment variable: DATABASE_URL". The monorepo keeps a single
// .env at the repo root, two levels above this file.
loadEnv({ path: resolve(import.meta.dirname, '../../.env') });

/**
 * Prisma 7 moved datasource connection config out of schema.prisma.
 *
 * This file is CLI-only (migrate / db / studio / generate). The running
 * application does NOT read it — PrismaClient is constructed with a
 * `@prisma/adapter-pg` driver adapter over the pool in prisma.service.ts, so the
 * API validates DATABASE_URL through the Zod env schema at boot (§9) rather than
 * letting Prisma read process.env behind our back.
 *
 * SHADOW_DATABASE_URL is required because several migrations are hand-written raw
 * SQL (generated tsvector column, CHECK constraints, REVOKE on LedgerEntry) and we
 * want `migrate dev` to diff them against a clean shadow database.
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
  datasource: {
    url: env('DATABASE_URL'),
    shadowDatabaseUrl: env('SHADOW_DATABASE_URL'),
  },
});
