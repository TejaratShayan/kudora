import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The list of routes anybody can call without signing in.
 *
 * Authentication is the default here — JwtAuthGuard is registered app-wide and
 * `@Public()` is the opt-out — which makes the opt-outs the whole security
 * boundary and worth pinning as a list rather than trusting to review. Adding
 * one is a deliberate act; this test turns it into a deliberate act that also
 * fails the build until somebody writes down why.
 *
 * Read from source rather than from Nest's metadata on purpose: a decorator can
 * be added to a controller that no test happens to instantiate, and this sees it
 * anyway.
 */

const SRC = new URL('../../src/', import.meta.url).pathname;

/** file path relative to src/, and the decorated handler's route line. */
const EXPECTED: readonly string[] = [
  // Kubernetes probes these before the pod is ready to answer anything else.
  'health/health.controller.ts',
  'health/health.controller.ts',
  // Sign in, refresh, and the two that must work while holding no token at all.
  'auth/auth.controller.ts',
  'auth/auth.controller.ts',
  'auth/auth.controller.ts',
  'auth/auth.controller.ts',
  /*
   * Avatar bytes. An <img src> cannot send an Authorization header and this
   * guard is bearer-only, so behind it every picture in the product rendered as
   * initials. The trade is written out at the handler: a user id is enough to
   * read that person's face, and nothing else here is readable at all.
   */
  'profiles/profiles.controller.ts',
];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return walk(full);
    return full.endsWith('.ts') ? [full] : [];
  });
}

describe('public routes', () => {
  it('is exactly the list that has been reviewed', () => {
    const found = walk(SRC)
      .flatMap((file) => {
        const decorators = readFileSync(file, 'utf8')
          .split('\n')
          // The decorator applied, not the word mentioned in a comment.
          .filter((line) => /^\s*@Public\(\)\s*$/.test(line));
        return decorators.map(() => file.slice(SRC.length));
      })
      .sort();

    expect(found).toEqual([...EXPECTED].sort());
  });
});
