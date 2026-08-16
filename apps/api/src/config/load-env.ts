/**
 * Loads and validates the environment exactly once, before Nest starts.
 *
 * Prisma 7 no longer auto-loads .env and neither does Node, so this is the only
 * place the file is read. Everything else consumes the parsed, typed result via
 * AppConfigService — nothing in the app touches `process.env` after this point.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

import { envSchema, productionGuardViolations } from './env.schema.js';
import type { Env } from './env.schema.js';

/**
 * Walks up from this file until it finds the workspace root. Resolving the repo
 * root by counting `..` segments breaks the moment the code runs from `dist/`
 * instead of `src/`, which is precisely when it is hardest to debug.
 */
export function findRepoRoot(from: string = import.meta.dirname): string {
  let dir = resolve(from);
  for (;;) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error(`Could not locate the workspace root (no pnpm-workspace.yaml above ${from})`);
    }
    dir = parent;
  }
}

export class EnvValidationError extends Error {
  constructor(readonly report: string) {
    super(report);
    this.name = 'EnvValidationError';
  }
}

/**
 * `source` is the environment that was actually validated, not `process.env`.
 *
 * They are the same thing in the running server and differ everywhere else —
 * and when they differ, reading `process.env` here annotates a variable as
 * "[not set]" based on an environment nobody validated. A report that describes
 * a different environment than the one that failed is worse than one that
 * says less.
 */
function formatIssues(error: z.ZodError, source: NodeJS.ProcessEnv): string[] {
  return error.issues
    .map((issue) => {
      const key = issue.path.join('.') || '(root)';
      const hint = source[key] === undefined ? '  [not set]' : '';
      return `  ${key}: ${issue.message}${hint}`;
    })
    .sort();
}

export interface LoadEnvOptions {
  /** Skip reading a .env file; useful when the environment is already injected. */
  readonly skipDotenv?: boolean;
  /** Source of truth for values. Defaults to `process.env`. */
  readonly source?: NodeJS.ProcessEnv;
}

/**
 * Parses the environment and throws a single, readable report listing EVERY
 * problem at once. Reporting one variable at a time turns configuring a new
 * deployment into a dozen restart cycles.
 */
export function loadEnv(options: LoadEnvOptions = {}): Env {
  /**
   * Whether a .env file was actually found, which decides how the failure
   * report tells you to fix it.
   *
   * There is no .env in a container and there must not be — configuration
   * arrives as environment variables from a ConfigMap and a Secret. The report
   * used to end with "Fix the values above in .env" unconditionally, so the
   * first thing anybody saw when a Secret key was missing was an instruction to
   * edit a file that does not exist in the image. That is a wrong turn taken
   * during a failed deployment, which is the worst time to take one.
   */
  let usingDotenv = false;

  if (!options.skipDotenv) {
    const root = findRepoRoot();
    const envPath = join(root, '.env');
    if (existsSync(envPath)) {
      loadDotenv({ path: envPath, quiet: true });
      usingDotenv = true;
    }
  }

  const source = options.source ?? process.env;
  const parsed = envSchema.safeParse(source);

  if (!parsed.success) {
    const lines = [
      'Kudora API refused to start: the environment is invalid.',
      '',
      ...formatIssues(parsed.error, source),
      '',
      ...(usingDotenv
        ? ['Fix the values above in .env (see .env.example for the annotated template).']
        : [
            'No .env file was found, so these come from the environment itself.',
            'In Kubernetes they are the kudora-config ConfigMap and the kudora-secrets',
            'Secret — see k8s/configmap.yaml and k8s/secret.example.yaml for which is which.',
          ]),
    ];
    throw new EnvValidationError(lines.join('\n'));
  }

  const violations = productionGuardViolations(parsed.data);
  if (violations.length > 0) {
    const lines = [
      'Kudora API refused to start: NODE_ENV=production with development-only settings.',
      '',
      ...violations.map((v) => `  - ${v}`),
      '',
      'These are not warnings. Each one is exploitable in a production deployment.',
    ];
    throw new EnvValidationError(lines.join('\n'));
  }

  return parsed.data;
}

/**
 * Reads the ldaps:// CA bundle eagerly so a missing or unreadable file is a boot
 * failure rather than a first-login failure. Paths in .env are relative to the
 * repo root, not to the process cwd.
 */
export function readCaBundle(env: Env): Buffer | null {
  if (!env.LDAP_CA_BUNDLE) return null;
  const path = resolve(findRepoRoot(), env.LDAP_CA_BUNDLE);
  if (!existsSync(path)) {
    throw new EnvValidationError(
      `LDAP_CA_BUNDLE points at ${path}, which does not exist.\n` +
        'ldaps:// verification needs the internal CA bundle; never disable verification instead.',
    );
  }
  return readFileSync(path);
}
