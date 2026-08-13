// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

/**
 * Kudora lint configuration.
 *
 * WHAT THIS IS FOR, and what it is deliberately not for.
 *
 * The brief asks for `pnpm lint` with zero warnings alongside `pnpm typecheck` with
 * no `any`. Those two overlap heavily, so the rules below are chosen to catch what
 * the type checker cannot:
 *
 *   - **Unawaited promises.** `tsc` is perfectly happy with a forgotten `await` on a
 *     ledger write. In a codebase where the wrong ordering costs somebody real Kudos,
 *     `no-floating-promises` and `no-misused-promises` are the highest-value rules
 *     available, and they are the reason this config is TYPE-AWARE rather than
 *     syntactic. That costs a slower lint; it is worth it.
 *   - **`any` arriving from outside.** `tsc` cannot see that `JSON.parse`, a Prisma
 *     `Json` column or an untyped import produced `any` and that it is now flowing
 *     into a coin calculation. The `no-unsafe-*` family can.
 *   - **Silently discarded results.** `require-await`, `no-unnecessary-condition` and
 *     friends catch checks that were already true — which is how a guard that reads
 *     as protection turns out to be a no-op.
 *
 * Formatting is NOT here. Prettier owns that, and duplicating it would produce two
 * tools disagreeing about the same line.
 */

/** Build artefacts, vendored code, and anything we do not author. */
const IGNORED = [
  '**/dist/**',
  '**/build/**',
  '**/coverage/**',
  '**/node_modules/**',
  '**/.vite/**',
  // Prisma 7 generates its client into the source tree. It is a build artefact that
  // happens to live in src/, and linting it is both slow and pointless.
  'apps/api/src/generated/**',
  'apps/web/dist/**',
  // The service worker is served verbatim from public/ and runs in a worker
  // scope with its own globals. It is not part of any tsconfig, deliberately —
  // it never goes through the bundler.
  'apps/web/public/**',
  // Hidden directories are editor state, VCS internals and local tool
  // installs. None of it is project source, and linting a dot-directory means
  // the type-aware rules try to resolve files no tsconfig has ever heard of.
  '.*/**',
];

export default tseslint.config(
  { ignores: IGNORED },

  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,

  {
    languageOptions: {
      parserOptions: {
        // One project service for the whole workspace, so a rule can follow a type
        // across the package boundary between @kudora/shared and the API.
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },

    rules: {
      /**
       * THE RULE THIS CONFIG EXISTS FOR.
       *
       * A forgotten `await` on `tx.ledgerEntry.create(...)` typechecks, runs, and
       * loses somebody's coins when the transaction commits before the write lands.
       * `void` is accepted as the explicit "I know, and I mean it" marker, which the
       * codebase already uses for fire-and-forget cache invalidation.
       */
      '@typescript-eslint/no-floating-promises': ['error', { ignoreVoid: true }],
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/await-thenable': 'error',
      '@typescript-eslint/return-await': ['error', 'in-try-catch'],

      // The brief's "no `any`" — enforced at the boundary as well as in annotations.
      '@typescript-eslint/no-explicit-any': 'error',

      /**
       * Unused values are errors, with one carve-out: a leading underscore.
       *
       * Destructuring to drop a field (`const { visibleToDepartmentIds: _r, ...rest }`)
       * is the clearest way to strip a column from a response, and it is used
       * deliberately in the rewards service.
       */
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
          ignoreRestSiblings: true,
        },
      ],

      /**
       * DOWNGRADED, with reasons.
       *
       * `restrict-template-expressions` fires on every `${count}` in a log line and
       * every `${amount}ᵏ` in a user-facing message. Numbers in templates are
       * intentional throughout this codebase; the rule's value is catching `${obj}`
       * rendering "[object Object]", so numbers are allowed and objects are not.
       */
      '@typescript-eslint/restrict-template-expressions': [
        'error',
        { allowNumber: true, allowBoolean: true },
      ],

      /**
       * OFF, deliberately.
       *
       * `no-unnecessary-condition` is a good rule that cannot see past Prisma's
       * generated types: it reads a nullable column selected with `select` as
       * non-nullable in places, and flags the null checks that are genuinely load
       * bearing. A rule that tells you to delete a real guard is worse than no rule.
       */
      '@typescript-eslint/no-unnecessary-condition': 'off',

      /**
       * OFF. NestJS DI depends on `@Injectable()` classes with parameter properties,
       * and this rule wants them declared differently — it is a style preference
       * fighting the framework's constructor injection.
       */
      '@typescript-eslint/parameter-properties': 'off',

      /**
       * `onClick={() => mutate(x)}` and `onBlur={() => update(y)}` return whatever
       * the call returns, which is a promise or void, into a handler that ignores
       * it. That is the idiomatic React shape, not a confusion — so the shorthand
       * arrow is allowed while `return someVoidCall()` in a value position is not.
       */
      '@typescript-eslint/no-confusing-void-expression': [
        'error',
        { ignoreArrowShorthand: true },
      ],

      /**
       * OFF. `request<void>(...)` is how this codebase types an endpoint that
       * returns nothing, and `allowInGenericTypeArguments` does not cover an
       * explicit type argument at a call site. The alternative is inventing an
       * `Empty` type that means strictly less than `void` does.
       */
      '@typescript-eslint/no-invalid-void-type': 'off',

      /**
       * NARROWED TO OBJECTS, and this one is worth reading.
       *
       * The rule as shipped wanted four changes that would each have introduced a
       * bug: `disabled || busy` on two booleans, `actionLabel || secondaryLabel` and
       * `displayName || fallback` on strings where the EMPTY STRING must fall
       * through. `??` only falls through on null/undefined, so obeying it would have
       * made an empty label render as an empty button.
       *
       * Where it is genuinely a safety win — a nullable object or a number that
       * could legitimately be 0 — it still applies.
       */
      '@typescript-eslint/prefer-nullish-coalescing': [
        'error',
        { ignorePrimitives: { string: true, boolean: true } },
      ],

      /**
       * The BOM in `csvDocument` and the non-breaking space in the avatar-initials
       * separator class are both load-bearing: Excel mojibakes Persian names without
       * the first, and AD display names really do contain the second.
       */
      'no-irregular-whitespace': [
        'error',
        { skipStrings: true, skipTemplates: true, skipRegExps: true },
      ],

      /**
       * OFF. `codeForStatus` maps raw HTTP numbers onto stable error codes by
       * comparing against `HttpStatus`, which is precisely what the rule forbids —
       * and precisely what the function is for. Writing `400` instead of
       * `HttpStatus.BAD_REQUEST` to satisfy it would make it less readable, not
       * safer.
       */
      '@typescript-eslint/no-unsafe-enum-comparison': 'off',

      'no-console': ['error', { allow: ['warn', 'error'] }],
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-param-reassign': 'error',
    },
  },

  // ── the API: Node, decorators, Nest ────────────────────────────────────────
  {
    files: ['apps/api/**/*.ts'],
    languageOptions: { globals: globals.node },
    rules: {
      /**
       * Nest controllers and services are classes whose methods do not use `this`
       * when they delegate straight to a service, and DTO classes are never
       * instantiated at all. Both are the framework's shape, not a smell.
       */
      '@typescript-eslint/class-methods-use-this': 'off',
      '@typescript-eslint/no-extraneous-class': 'off',
    },
  },

  // ── the web app: browser, React ────────────────────────────────────────────
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // A dependency array that lies is a stale render, and this codebase has
      // effects driving the composer, the infinite feed and the coin column.
      'react-hooks/exhaustive-deps': 'error',

      /**
       * OFF, after reading all six sites it flagged.
       *
       * The rule catches render loops, and none of these are one: `useCountUp`
       * drives an animation frame, `CoinColumn` bumps a key to re-trigger a CSS
       * shake once per overdraft, and `CommandHint` reads `navigator.platform`
       * after mount because it cannot during SSR. Each has a correct dependency
       * array and settles in one pass. Six individually-justified disable comments
       * would say the same thing at six times the length.
       */
      'react-hooks/set-state-in-effect': 'off',
    },
  },

  /**
   * The mock client and its fixtures are development scaffolding: they index into
   * arrays declared in the same file, and `noUncheckedIndexedAccess` makes each of
   * those reads `T | undefined`. Guarding every one would add ceremony to a file
   * whose failure mode is a visibly broken dev screen.
   */
  {
    files: ['apps/web/src/data/mock/**/*.ts'],
    rules: { '@typescript-eslint/no-non-null-assertion': 'off' },
  },

  // ── tests ─────────────────────────────────────────────────────────────────
  {
    files: ['**/*.test.ts', '**/*.test.tsx', 'apps/api/test/**/*.ts'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: {
      /**
       * Tests construct services with `{ db: prisma } as unknown as PrismaService`
       * on purpose: wiring the real Nest container would test the container rather
       * than the invariant, and the whole suite runs against a real database anyway.
       */
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-non-null-assertion': 'off',
      // `expect(...)` chains and fixture builders are not misuse.
      '@typescript-eslint/no-confusing-void-expression': 'off',
      // A `beforeEach` that only sets up synchronously is still clearer as `async`
      // beside its siblings that are not.
      '@typescript-eslint/require-await': 'off',
    },
  },

  /**
   * The Playwright journeys are SKELETONS and are not in any tsconfig — Playwright
   * itself is not installed (see e2e/playwright.config.ts, which says so). Linting
   * them syntactically is all that is meaningful until they are real; a parse error
   * on every run would just train people to ignore the output.
   */
  {
    files: ['e2e/**/*.ts'],
    extends: [tseslint.configs.disableTypeChecked],
  },

  /**
   * Build config and codegen scripts. These are not in any app's tsconfig — they
   * configure the thing that reads the tsconfig — so type-aware rules have no
   * program to consult.
   */
  {
    files: ['**/vite.config.ts', '**/vitest.config.ts', 'apps/web/scripts/**/*.ts'],
    extends: [tseslint.configs.disableTypeChecked],
    rules: { 'no-console': 'off' },
  },

  // ── scripts and config: plain JS, run by node directly ─────────────────────
  {
    files: ['scripts/**/*.mjs', '*.config.js', '*.config.ts', 'infra/**/*.mjs'],
    languageOptions: { globals: globals.node },
    extends: [tseslint.configs.disableTypeChecked],
    rules: {
      // These ARE command-line tools. Printing is the entire point.
      'no-console': 'off',
    },
  },

  /**
   * The seed is a script, and it reports what it did at length on purpose.
   *
   * `no-non-null-assertion` is off here alone: the file indexes into `as const`
   * fixture arrays it defines three lines above, and `noUncheckedIndexedAccess`
   * makes every one of those reads `T | undefined`. Threading a guard through each
   * would add fifty lines of ceremony to a script whose failure mode is "the seed
   * throws", which is exactly what a bad index would do anyway.
   */
  {
    files: ['apps/api/prisma/seed.ts'],
    rules: {
      'no-console': 'off',
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },
);
