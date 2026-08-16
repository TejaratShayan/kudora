#!/usr/bin/env node
/**
 * Proves the API can actually RUN from its compiled output.
 *
 * ── The bug this exists to prevent ───────────────────────────────────────────
 *
 * `@kudora/shared` published `"exports": { ".": "./src/index.ts" }` — a
 * TypeScript file. Every tool in the repo was happy: `tsc` typechecked against
 * the source, Vite transpiled it, and `nest start` transpiled it in development.
 * `node dist/src/main.js` — the one command production runs — had never been
 * executed, and it could not work: Node resolved the package to a `.ts` file and
 * then failed to resolve that file's own `./constants.js` import, because only
 * `constants.ts` existed.
 *
 * The whole verify pipeline was green while the production entrypoint was
 * broken, because "it compiles" and "it runs" are different claims and only the
 * first was being checked.
 *
 * ── Why it spawns a process ──────────────────────────────────────────────────
 *
 * Module resolution depends on WHERE the import happens. This script lives at
 * the repo root, where the workspace package is not linked, so importing it here
 * would prove nothing about what the API sees. The child runs with its cwd
 * inside apps/api and imports the package by name — which is exactly what the
 * compiled server does at boot.
 */
import { execFileSync } from 'node:child_process';
import { builtinModules } from 'node:module';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const failures = [];

/** Exported values the API imports at runtime. If these resolve, the wiring works. */
const REQUIRED = ['findForbidden', 'toJalali', 'checkPayoutRequest', 'RECOGNITION_RULES'];

const probe = `
  const missing = [];
  const m = await import('@kudora/shared');
  for (const name of ${JSON.stringify(REQUIRED)}) {
    if (m[name] === undefined) missing.push(name);
  }
  if (missing.length) { console.error('MISSING:' + missing.join(',')); process.exit(2); }
`;

try {
  execFileSync(process.execPath, ['--input-type=module', '-e', probe], {
    cwd: join(ROOT, 'apps/api'),
    stdio: ['ignore', 'ignore', 'pipe'],
    encoding: 'utf8',
  });
} catch (error) {
  const detail = String(error.stderr ?? error.message)
    .split('\n')
    .find((line) => line.trim().length > 0);
  failures.push(
    `Node cannot import @kudora/shared from apps/api:\n      ${detail}\n` +
      '      This is what production does. If the package exports TypeScript, fix\n' +
      '      its "exports" field rather than this check.',
  );
}

/**
 * The compiled package has to exist on disk too. `exports` can name a file that
 * was never built, and an import resolved through a different condition would
 * not notice.
 */
if (!existsSync(join(ROOT, 'packages/shared/dist/index.js'))) {
  failures.push(
    'packages/shared/dist/index.js is missing. Node resolves the package to its\n' +
      '      compiled output, so the shared build must run before anything that runs\n' +
      '      the API.',
  );
}

/**
 * Every package the SERVER imports is a production dependency.
 *
 * ── The bug this exists to prevent ───────────────────────────────────────────
 *
 * `dotenv` was a devDependency, and `src/config/load-env.ts` imported it at the
 * top level — the first thing main.ts calls. Nothing noticed for months: in
 * development and in every build stage the dev dependencies are installed, so it
 * resolved. It only vanished in the production image, where the tree is
 * installed with `--prod`, and the failure was the container exiting on its
 * first line with ERR_MODULE_NOT_FOUND.
 *
 * The check above proves ONE package resolves and does it in a tree that still
 * has dev dependencies, so it could never have seen this. This is the same
 * question asked of the whole import graph: not "does it resolve here" but "is
 * it declared in the place that survives a production install".
 *
 * Reads the compiled output rather than the source, because that is what ships —
 * a `import type` erased by tsc is correctly absent here, and would be a false
 * positive if the sources were scanned instead.
 */
const API = join(ROOT, 'apps/api');
const DIST = join(API, 'dist/src');

if (existsSync(DIST)) {
  const manifest = JSON.parse(readFileSync(join(API, 'package.json'), 'utf8'));
  const declared = new Set(Object.keys(manifest.dependencies ?? {}));
  const dev = new Set(Object.keys(manifest.devDependencies ?? {}));
  const builtin = new Set(builtinModules);

  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.js')) files.push(full);
    }
  };
  walk(DIST);

  /*
   * Statement position, and `[^;]` rather than `[\s\S]` between the keyword and
   * `from` — that is the part that matters. A lazy any-character walk crosses
   * statement boundaries, and the first version of this check reported a package
   * named "never existed": it started at a real `import` and wandered several
   * hundred lines down into an OpenAPI description containing the words
   * `from "never existed"`. No import statement holds a semicolon before its
   * `from`, so this cannot leave the statement it started in.
   */
  const IMPORT = /^\s*(?:import\s[^;]*?from\s*|export\s[^;]*?from\s*|import\s*)['"]([^'"]+)['"]/gm;
  const offenders = new Map();

  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    for (const [, spec] of source.matchAll(IMPORT)) {
      if (spec.startsWith('.') || spec.startsWith('node:')) continue;
      const pkg = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
      if (builtin.has(pkg) || declared.has(pkg) || offenders.has(pkg)) continue;
      offenders.set(pkg, relative(API, file));
    }
  }

  for (const [pkg, file] of offenders) {
    failures.push(
      `${pkg} is imported by the server but is not in apps/api "dependencies"\n` +
        `      (${dev.has(pkg) ? 'it is a devDependency' : 'it is not declared at all'}, first seen in ${file}).\n` +
        '      The production image installs with --prod, so this resolves everywhere\n' +
        '      except where it matters.',
    );
  }
}

if (failures.length > 0) {
  console.error('\n✖ runtime check failed:\n');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log(
  '✓ runtime check: the API resolves @kudora/shared as JavaScript, and every\n' +
    '  package the server imports is a production dependency',
);
