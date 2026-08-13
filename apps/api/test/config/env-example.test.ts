import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { envSchema } from '../../src/config/env.schema.js';

/**
 * `.env.example` documents every variable the schema knows about.
 *
 * It is the only file in the repository that tells somebody what this service
 * needs to run — `.env` is gitignored and holds a real credential — so a
 * variable that exists in the schema and not here is invisible until a
 * deployment fails at boot, and one that exists here and not in the schema is
 * an instruction to set something that does nothing.
 *
 * Three had already drifted when this was written: LDAP_HOST_FALLBACK_IP,
 * LDAP_NETBIOS_DOMAIN and SWAGGER_ENABLED. Two of those were LDAP settings for
 * the deployment this product exists to talk to.
 *
 * Commented-out keys count as documented. `# SWAGGER_ENABLED=false` is the right
 * shape for an optional flag whose default depends on NODE_ENV — writing it
 * live would make the example set it.
 */

const EXAMPLE = new URL('../../../../.env.example', import.meta.url).pathname;

/** `FOO=`, or `# FOO=` for an optional one shown but not set. */
const KEY = /^#?\s*([A-Z][A-Z0-9_]*)=/;

function documentedKeys(): Set<string> {
  const lines = readFileSync(EXAMPLE, 'utf8').split('\n');
  const keys = new Set<string>();
  for (const line of lines) {
    const match = KEY.exec(line.trim());
    if (match !== null) keys.add(match[1]!);
  }
  return keys;
}

describe('.env.example', () => {
  it('documents every variable the schema reads', () => {
    const documented = documentedKeys();
    const declared = Object.keys(envSchema.shape);
    expect(declared.filter((key) => !documented.has(key))).toEqual([]);
  });

  it('does not tell anybody to set a variable nothing reads', () => {
    const declared = new Set(Object.keys(envSchema.shape));
    /*
     * docker-compose reads a handful directly rather than through the schema —
     * they configure the containers, not the API — so they are legitimately
     * documented here and absent from the Zod object.
     */
    const composeOnly = new Set([
      'LDAP_ADMIN_PASSWORD',
      'LDAP_CONFIG_PASSWORD',
      'WEB_PORT',
      'VITE_API_MODE',
      'VITE_API_BASE',
      // Read by infra/postgres/init/02-app-role.sh at first volume init, to
      // create the least-privilege runtime role. The API never sees it — it
      // connects with whatever DATABASE_URL names.
      'APP_DB_PASSWORD',
    ]);
    const stale = [...documentedKeys()].filter((key) => !declared.has(key) && !composeOnly.has(key));
    expect(stale).toEqual([]);
  });
});
