import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The web bundle shipped the whole of zod, and used none of it.
 *
 * `@kudora/shared` re-exports `./schemas/index.js` from its barrel, and those
 * schemas import zod. The web imports the barrel for constants, the Jalali
 * helpers and the audit action list — never for validation — but with no
 * `sideEffects` declaration the bundler cannot prove that dropping the schemas
 * is safe, so it kept them. 316 references to `_zod` in the `format` chunk,
 * which loads on FIRST PAINT.
 *
 * `"sideEffects": false` is what makes it droppable. Measured before and after:
 * total gzipped JS 273 kB -> 255 kB, and the format chunk 32 kB -> 14 kB.
 *
 * This asserts the declaration rather than the bundle, because asserting the
 * bundle would mean building it inside a unit test. To re-verify the real thing:
 *
 *     pnpm --filter @kudora/web build
 *     grep -o _zod apps/web/dist/assets/*.js | wc -l     # must be 0
 */
describe('shared package is tree-shakeable', () => {
  it('declares sideEffects: false, which is what keeps zod out of first paint', () => {
    const manifest: unknown = JSON.parse(
      readFileSync(new URL('../../../../packages/shared/package.json', import.meta.url), 'utf8'),
    );

    expect(manifest).toMatchObject({ name: '@kudora/shared', sideEffects: false });
  });
});
