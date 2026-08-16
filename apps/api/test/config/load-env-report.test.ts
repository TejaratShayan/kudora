import { describe, expect, it } from 'vitest';

import { EnvValidationError, loadEnv } from '../../src/config/load-env.js';

/**
 * What the failure report tells you to go and fix.
 *
 * ── Why this is worth a test ─────────────────────────────────────────────────
 *
 * The report used to end with "Fix the values above in .env" whatever the
 * situation. Running the production image showed why that is wrong: there is no
 * .env in a container and there must not be — configuration arrives as
 * environment variables from a ConfigMap and a Secret — so the first thing an
 * operator saw when a Secret key was missing was an instruction to edit a file
 * that does not exist in the image.
 *
 * The container branch is the one that matters and the one nobody exercises by
 * accident, because every developer has a .env sitting next to them.
 */

/** Forces the no-dotenv path — which is exactly what the image has. */
function reportFor(source: NodeJS.ProcessEnv): string {
  try {
    loadEnv({ source, skipDotenv: true });
  } catch (error) {
    if (error instanceof EnvValidationError) return error.report;
    throw error;
  }
  throw new Error('Expected the environment to be rejected, but it was accepted.');
}

describe('the environment failure report', () => {
  it('POINTS AT THE CONFIGMAP AND SECRET WHEN THERE IS NO .env — the container', () => {
    const report = reportFor({ NODE_ENV: 'production' });

    expect(report).toContain('kudora-config');
    expect(report).toContain('kudora-secrets');
    // The wrong turn, taken during a failed deployment.
    expect(report).not.toContain('Fix the values above in .env');
  });

  it('LISTS EVERY MISSING VARIABLE AT ONCE, NOT THE FIRST ONE', () => {
    const report = reportFor({});

    /*
     * Reporting one variable per restart turns configuring a new deployment
     * into a dozen crash-loops, each costing a pull and a probe timeout.
     */
    for (const key of ['DATABASE_URL', 'JWT_ACCESS_SECRET', 'LDAP_BIND_DN', 'WEB_URL']) {
      expect(report, `expected ${key} in the report`).toContain(key);
    }
    expect(report).toContain('[not set]');
  });

  it('STILL NAMES THE FILE WHEN THERE IS ONE — a laptop', () => {
    /*
     * `skipDotenv` is false, and this repo has a .env two levels up, so this
     * takes the branch a developer actually sees. The source is passed
     * explicitly so a complete local .env cannot make the case unreachable.
     */
    let report = '';
    try {
      loadEnv({ source: { NODE_ENV: 'development' } });
    } catch (error) {
      if (!(error instanceof EnvValidationError)) throw error;
      report = error.report;
    }

    expect(report).toContain('.env.example');
    expect(report).not.toContain('kudora-secrets');
  });
});
