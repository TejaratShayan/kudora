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
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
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

if (failures.length > 0) {
  console.error('\n✖ runtime check failed:\n');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log('✓ runtime check: the API resolves @kudora/shared as JavaScript, as production will');
