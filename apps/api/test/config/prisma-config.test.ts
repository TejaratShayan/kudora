import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The Prisma CLI config loads under every environment it actually runs in.
 *
 * ── Why this is a test and not a comment ─────────────────────────────────────
 *
 * This file broke two container images and neither failure was visible from
 * reading it. `env()` throws while the config MODULE is loading, before Prisma
 * knows which command was asked for, so a missing variable failed commands that
 * never needed one:
 *
 *   - `prisma generate` in the API image: no .env in a container, so the build
 *     stopped at "Cannot resolve environment variable: DATABASE_URL" while
 *     generating a client that touches no database.
 *   - `prisma migrate deploy` in the migration image: DATABASE_URL is set there,
 *     SHADOW_DATABASE_URL never is — a shadow database is a `migrate dev`
 *     concept. That one would not have failed a build. It would have failed a
 *     release, inside the Job that runs before the rollout.
 *
 * Three environments, one per real caller. The local one is the only one a
 * developer ever sees, which is exactly why the other two need a test.
 *
 * `dotenv` is stubbed to a no-op because the config loads the repo-root .env by
 * absolute path — without the stub, deleting a variable from `process.env` here
 * would simply be undone by the file, and all three cases would look identical
 * and pass for the wrong reason.
 */

vi.mock('dotenv', () => ({ config: () => ({ parsed: {} }) }));

const SAVED = { db: process.env.DATABASE_URL, shadow: process.env.SHADOW_DATABASE_URL };

async function loadConfig(env: { DATABASE_URL?: string; SHADOW_DATABASE_URL?: string }) {
  delete process.env.DATABASE_URL;
  delete process.env.SHADOW_DATABASE_URL;
  if (env.DATABASE_URL !== undefined) process.env.DATABASE_URL = env.DATABASE_URL;
  if (env.SHADOW_DATABASE_URL !== undefined) process.env.SHADOW_DATABASE_URL = env.SHADOW_DATABASE_URL;

  // The module reads process.env at evaluation time, so each case needs a fresh
  // evaluation rather than the cached one.
  vi.resetModules();
  const loaded = (await import('../../prisma.config.js')) as {
    default: { schema?: string; datasource?: { url?: string; shadowDatabaseUrl?: string } };
  };
  return loaded.default;
}

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  if (SAVED.db === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = SAVED.db;
  if (SAVED.shadow === undefined) delete process.env.SHADOW_DATABASE_URL;
  else process.env.SHADOW_DATABASE_URL = SAVED.shadow;
});

describe('the Prisma CLI config', () => {
  it('LOADS WITH NO DATABASE AT ALL — the API image build, running `generate`', async () => {
    const config = await loadConfig({});

    // The whole failure: this used to throw here, in a build whose only job was
    // to generate a client from a schema file.
    expect(config.schema).toBe('prisma/schema.prisma');
    expect(config.datasource).toBeUndefined();
  });

  it('LOADS WITH A DATABASE AND NO SHADOW — the migration image, running `migrate deploy`', async () => {
    const config = await loadConfig({ DATABASE_URL: 'postgresql://u:p@db:5432/kudora' });

    expect(config.datasource?.url).toBe('postgresql://u:p@db:5432/kudora');
    // Absent, not empty: a shadow database is never configured in production,
    // and an empty string here would be a connection string Prisma tries to use.
    expect(config.datasource?.shadowDatabaseUrl).toBeUndefined();
  });

  it('CARRIES BOTH WHEN BOTH ARE SET — a laptop running `migrate dev`', async () => {
    const config = await loadConfig({
      DATABASE_URL: 'postgresql://u:p@localhost:55433/kudora',
      SHADOW_DATABASE_URL: 'postgresql://u:p@localhost:55433/kudora_shadow',
    });

    expect(config.datasource?.url).toContain('/kudora');
    expect(config.datasource?.shadowDatabaseUrl).toContain('/kudora_shadow');
  });

  it('TREATS AN EMPTY STRING AS UNSET, WHICH IS HOW A COMPOSE FILE SPELLS "MISSING"', async () => {
    // `DATABASE_URL=` in an env file, or an unresolved ${VAR} in compose, both
    // arrive as an empty string. Passing that through would hand Prisma a
    // connection string of nothing and fail somewhere less obvious.
    const config = await loadConfig({ DATABASE_URL: '', SHADOW_DATABASE_URL: '' });
    expect(config.datasource).toBeUndefined();
  });
});
