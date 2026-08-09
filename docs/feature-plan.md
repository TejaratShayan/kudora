# Kudora — feature build plan

Gap analysis, migration plan and implementation order for the 10 requested features.
Grounded in the repo as it stands (38 models, 6 migrations, 298 passing tests), not
in the brief's assumptions.

---

## 1. Gap analysis

Legend: **Exists** = usable today · **Partial** = model exists, no behaviour ·
**New** = nothing there.

### 1. Vendors — mostly NEW
- **New**: `Vendor` model, `Reward.vendorId`, admin CRUD, storefront filter.
- **Already correct**: the café is *already* not special-cased. I verified — the only
  occurrences of `espresso` outside seed data are a doc comment and web fixtures, and
  behaviour is driven by `category = CAFE` + `fulfillmentType = INSTANT_VOUCHER`.
  The `Reward.slug` doc comment already says it is "a slug, never a behaviour switch".
  This constraint is a *regression guard*, not new work — so it gets a lint-style test
  rather than a refactor.

### 2. User profile — Partial
- **Exists**: `/people/:userId` web route, `User.avatarUrl`, `hasDirectoryPhoto`,
  `hideFromLeaderboard`, `Streak`, `UserBadge`, `Recognition.visibility`.
- **New**: avatar upload (validation, EXIF strip, stable serving path), the activity
  timeline aggregate endpoint, milestone derivation.
- **Good news on the sync constraint**: `user-provisioning.service.ts` writes
  `joinedAt` only on *create*, and never writes `avatarUrl` at all. So "sync must not
  clobber a user upload" holds today by omission. It needs to become explicit before
  AD photo sync is ever added, or it will silently regress.

### 3. Admin settings — Partial
- **Exists**: `Setting` store with a caching `SettingsService` (`getInt`, `getBoolean`,
  `set`, cache invalidation), `AllowanceRule` (department + role), and `allowanceFor()`
  already resolving role → department → global with a specificity score.
- **New**: per-**user** allowance override (the missing first tier), an admin settings
  API + UI, tag CRUD, `Tag.suggestedAmount`, and wiring the anti-trading cap to read
  from `Setting` at send time instead of the shared constant.
- **Note**: `ANTI_TRADING_DEFAULTS.pairSpendableCapPerSeason` is currently only a
  bootstrap constant. The seed writes it to `Setting`, but no runtime code reads it
  back yet — because no send endpoint exists.

### 4. Sending kudos — Partial (bigger than it looks)
- **Exists**: the whole schema, `applyPairCap`, `RECOGNITION_RULES`, DB CHECKs
  (`amount > 0`, no self-send), 115 integration tests on the ledger.
- **New**: **there is no send endpoint at all.** Milestone 2 delivered auth only.
  This is the core loop and the largest single piece of work here.
- **New**: shared Zod schema so API and UI cannot diverge; the third-party privacy
  leak tests.

### 5. Rewards/vouchers admin — Partial
- **Exists**: `Reward` (with `dailyLimitPerUser`, `voucherTtlMinutes`,
  `visibleToDepartmentIds`, `requiresApproval`, bilingual `Json`), `RedemptionVoucher`.
- **New**: admin CRUD endpoints + UI. No schema change beyond `vendorId`.

### 6. Reward request queue — Partial
- **Exists**: `Redemption` with full status enum, `approverId`, `decisionNote`,
  `quarterKey`, `dayKey`; voucher lifecycle proven by tests.
- **New**: queue endpoints, approve/reject posting through the ledger, bulk actions,
  CSV export (with formula-injection escaping — flagged in the security review).

### 7. Birthdays and anniversaries — Partial
- **Exists**: `User.birthday` (`@db.Date`), `User.joinedAt`, `NotificationType.ANNIVERSARY`.
- **New**: admin overrides that survive sync, grant configuration (including
  per-year-of-service scaling), **two new `LedgerType` values**, an idempotency
  anchor, the scheduled job, and audit rows.
- **Riskiest work here** — it creates coins from nothing.

### 8. Celebrations on the feed — New
- Entirely new UI. Depends on 7 for data. Motion tokens already exist in
  `design-tokens.ts` (`springCard`, `coinFlightMs`, reduced-motion rules in DESIGN.md §5).

### 9. Surveys → achievements — New
- **Exists to build on**: `Badge.criteria` (`Json`), `UserBadge.progress` (`Json`),
  `Season`. Existing criteria kinds: `GIVEN_COUNT`, `TAG_COUNT`,
  `DISTINCT_DEPARTMENTS`, `GIVING_STREAK_MONTHS`, `HIGH_RECEIVED_LOW_GIVEN`.
- **New**: the entire survey subsystem, the scoring/awarding job, k-anonymity
  enforcement, and the pseudonymity ADR.
- Achievement criteria **extend** `Badge.criteria` with new `kind` values rather than
  forming a parallel system, as instructed.

### 10. Public profiles — same work as 2
Folded into feature 2; called out separately only for the achievement/tag/streak
surfacing, which is a query concern rather than new schema.

---

## 2. Migration plan

One coherent sequence. Each ships with seed updates and tests.

### M1 — `system_grants_and_dates` (feature 7)

New enum values (`ALTER TYPE ... ADD VALUE IF NOT EXISTS`, in their own migration
because Postgres forbids using a new enum value in the transaction that added it):

```
LedgerType        += BIRTHDAY_GRANT, ANNIVERSARY_GRANT, ACHIEVEMENT_AWARD
NotificationType  += BIRTHDAY, ACHIEVEMENT_AWARDED, SURVEY_OPEN, SURVEY_CLOSING
```

New model — the idempotency anchor:

```
SystemGrant  id, userId, kind(SystemGrantKind), periodKey, amount, yearsOfService?,
             ledgerEntryId?, grantedAt
             @@unique([userId, kind, periodKey])     ← the whole guarantee
```

`periodKey` is `"2026"` for a birthday/anniversary year. The unique constraint is what
makes a re-run or a mid-job restart unable to double-pay; it is checked by the
database, not by the job's own bookkeeping. The ledger's existing
`@@unique([userId, type, refType, refId])` is a second, independent backstop.

`User` gains override + provenance columns, so sync can never overwrite an admin's
correction:

```
birthdayOverride     Date?
joinedAtOverride     Timestamptz?
birthdaySource       DateSource  (DIRECTORY | ADMIN)
joinedAtSource       DateSource  (DIRECTORY | ADMIN)
showBirthday         Boolean @default(true)   // feature 8 opt-out
```

Effective values resolve override → directory. Sync writes only the directory columns.

Settings keys: `celebration.birthdayGrantAmount`, `celebration.anniversaryBaseAmount`,
`celebration.anniversaryPerYearAmount`, `celebration.anniversaryYearTable` (JSON),
`celebration.enabled`.

### M2 — `vendors` (feature 1)
```
Vendor  id, slug, name(Json), description(Json?), logoUrl?, contactEmail?,
        contactPhone?, isActive, sortOrder,
        defaultFulfillmentType?, defaultRequiresApproval?, defaultVoucherTtlMinutes?
Reward  += vendorId (nullable FK, SetNull)
```
Nullable so existing rewards migrate without invention; the seed backfills the café
menu to a "Company Café" vendor and the rest to their real suppliers.

### M3 — `allowance_user_override_and_tag_suggestion` (feature 3)
```
UserAllowanceOverride  id, userId @unique, amount, reason, updatedBy, updatedAt
Tag                    += suggestedAmount Int?   // pre-fills the picker, never enforced
```
`allowanceFor()` gains a **user tier ahead of role**, making the order
user → role → department → global.

> Deviation worth flagging: the brief says resolution order is
> "user → role → department → global", but the code today scores *department* as more
> specific than role (department = 2, role = 1). I will follow the brief's stated order
> and change the scoring, since it is the explicit instruction — but it is a
> behaviour change to existing resolution, so it ships with a test that pins the new
> order and a note in the admin UI showing which tier won.

### M4 — `surveys` (feature 9)
```
Survey          id, slug, title(Json), description(Json), cadence(SurveyCadence),
                status(SurveyStatus), opensAt, closesAt, audience(Json),
                minResponsesToReveal Int, seasonId?, createdBy
SurveyQuestion  id, surveyId, kind(SurveyQuestionType), prompt(Json), options(Json?),
                required, sortOrder
SurveyResponse  id, surveyId, responderId, submittedAt
                @@unique([surveyId, responderId])   ← one vote per person
SurveyAnswer    id, responseId, questionId, valueInt?, valueText?, subjectUserId?
SurveyAggregate id, surveyId, questionId, bucket, count, score, computedAt
```
`SurveyAggregate` is what admins read. **No endpoint ever joins `SurveyResponse` to
`User`** — enforced at the repository layer with a test, per the instruction.

Settings: `survey.minResponsesToReveal` (default 5).

### M5 — `achievement_criteria` (feature 9)
No new table. New `Badge.criteria.kind` values:
`SURVEY_TOP_RATED`, `SURVEY_PARTICIPATION`, `SURVEY_SCORE_THRESHOLD`, plus optional
`rewardKudos Int` on the criteria object, awarded via `ACHIEVEMENT_AWARD`.

### M6 — `profile_avatars` (feature 2)
```
User  += avatarSource (DIRECTORY | UPLOAD | NONE), avatarUpdatedAt?
```
`hasDirectoryPhoto` stays as the AD-side fact; `avatarSource` is the resolution rule.
Sync may only write when `avatarSource != UPLOAD`.

---

## 3. Implementation order

Ledger-touching work first, as instructed, because it is where a bug mints money.

| # | Step | Ships | Why here |
|---|---|---|---|
| 1 | **M1 + celebration grants (7)** | Job posts birthday/anniversary grants, idempotent, audited | Riskiest: a new coin source. Small, self-contained, provable. |
| 2 | **Grant tests** | Money-integrity suite extended | Double-pay, restart mid-job, timezone boundary, conservation |
| 3 | **Celebrations UI (8)** | Feed shows today's celebrations | Pure read of step 1; no new risk |
| 4 | **Send endpoint (4)** | The core loop finally works end to end | Everything else is decoration without it; unblocks 2, 10 |
| 5 | **Privacy tests (4)** | Private recognitions proven not to leak | Must land *with* the endpoint, not after |
| 6 | **M3 + admin settings (3)** | Allowance tiers, tag CRUD, anti-trading toggle | Send endpoint now has real settings to read |
| 7 | **M2 + vendors (1)** | Vendor CRUD, storefront filter | Independent; low risk |
| 8 | **M5/M6 + profile (2, 10)** | Public profile, timeline, avatar upload | Needs 4 for timeline content |
| 9 | **Rewards/voucher admin (5)** | Admin CRUD | No schema change |
| 10 | **Redemption queue (6)** | Approve/reject through the ledger | Ledger-touching, but reuses proven hold/spend paths |
| 11 | **M4 + surveys (9)** | Survey subsystem + scoring job + ADR | Largest; depends on achievements being stable |

Steps 1–3 are shippable on their own. Step 4 is the point at which Kudora becomes the
product it claims to be.

### Progress

| Step | State | Notes |
|---|---|---|
| 1 — M1 + celebration grants | **done** | `SystemGrant` unique constraint is the guarantee |
| 2 — grant tests | **done** | double-pay, restart, timezone boundary, conservation |
| 3 — celebrations UI | **done** | rail on the wall; opens the composer on the celebrant |
| 4 — send endpoint | **done** | verified over real HTTP, including idempotent replay |
| 5 — privacy tests | **done** | private recognitions proven not to leak to a third party |
| 6 — M3 + admin settings | **done** | see ADR-0004; API, UI, 79 new tests |
| 7 — M2 + vendors | **done** | supplier CRUD, storefront filter, slug regression guard |
| 9 — rewards admin | **done** | storefront read, catalogue CRUD, stock by delta |
| 10 — redemption queue | **done** | full lifecycle through the ledger, counter, CSV |
| 11 — M4 + surveys | **done** | see ADR-0005; k-anonymity, achievements, scoring job |
| 8 — M6 + profiles | **done** | public profile, timeline, avatar upload with EXIF stripping |
| 11 | not started | surveys |

Step 9 also closed three pieces of carried-over debt: `spendable` was being computed
as `earnedBalance - heldBalance` in three places, which double-charged an open
voucher; the boot log printed the configured URL rather than the port it had actually
bound; and `Reward` had carried no CHECK constraints since init, which stopped being
survivable the moment an API could write it.

Step 11 found a real double-award bug, live rather than in a test: scoring a survey
twice awarded 24 badges and then 24 more. `@@unique([userId, badgeId, seasonId])` does
not constrain anything when `seasonId` is NULL — the SAME NULLs-are-distinct trap
already closed once on `AllowanceRule`, missed a second time. Closed with a partial
unique index and pinned by a re-score test. No Kudos were minted only because no
seeded badge carries `rewardKudos`.

**The quality gate is now complete.** `pnpm verify` runs the migration guard, the
secret scan, **`pnpm lint` (ESLint 10, type-aware, zero warnings)**, `pnpm typecheck`
and 680 tests. The lint config is deliberately narrow: it exists to catch what `tsc`
cannot — unawaited promises on ledger writes, `any` arriving from `JSON.parse` or a
Prisma `Json` column, and dependency arrays that lie.

Setting it up found four real defects, all invisible to the type checker:

- `csvCell` turned an object into the string `"[object Object]"` in the redemption
  export — a cell that looks like data and carries none.
- `generateVoucherCode` could append the literal `"undefined"` to a café code: under
  `noUncheckedIndexedAccess` the fallback `VOUCHER_ALPHABET[0]` is itself
  `string | undefined`.
- The web HTTP client built headers by spreading `init?.headers`. `HeadersInit` may
  be a `Headers` instance, whose entries live behind an internal slot — so every
  header a caller passed would have vanished silently.
- `useHotkey` wrote a ref during render, which StrictMode's discarded first render
  can clobber.

And it was **wrong four times**, which is worth recording: `prefer-nullish-coalescing`
wanted `disabled || busy`, `actionLabel || secondaryLabel` and `displayName || fallback`
changed to `??`, each of which depends on the empty string or `false` falling through.
Obeying it would have introduced bugs, so the rule is narrowed to objects and numbers
rather than switched off.

Step 7 confirmed the gap analysis was right that the café is not special-cased — the
guard it ships (`test/rewards/no-slug-behaviour.test.ts`) was written to fail first,
against a deliberately planted `slug === 'espresso'`, and named the offending file.

Step 3 also turned up two problems of its own:

- **The seed's service accounts would have been paid celebration grants.** The café
  counter login and the bootstrap administrator both carry a `joinedAt`, so the job
  would have minted real Kudos for a shared counter device every year and the wall
  would have congratulated it. `User.isServiceAccount` now separates "not a person"
  from `hideFromLeaderboard`, which is a preference a real employee may set.
- **No seeded user had a birthday at all** — 0 of 72, because the live directory
  carries none. The rail had nothing to render. The seed now generates them, with a
  handful deliberately falling on the next few real days and one person opted out, so
  both the populated and the privacy paths are visible in development.

Three things surfaced during step 6 that were not in the original gap analysis:

- **The seed created no administrator at all.** Roles come from AD group mappings, a
  fresh database has none, and every seeded user was a plain `EMPLOYEE` — so the
  entire admin surface was unreachable locally. Fixed with a dedicated
  `kudora.admin` account granted through `RoleOverride` (not by writing `User.roles`,
  which the nightly sync overwrites).
- **`AllowanceRule`'s unique constraint did not hold for NULL components.** See
  ADR-0004; closed with two partial unique indexes.
- **Re-running the seed silently corrupted the database.** It generates a history
  rather than upserting one, so a second run stacked a second history on the first and
  left every wallet adrift from the ledger. It now refuses at the front, where the fix
  is still a reset.

### Two decisions already made, being followed

- **Label weight is `multiplierBps` only.** A fixed per-label amount would bypass the
  allowance and make the per-pair anti-trading cap unenforceable, since the cap is
  expressed in Kudos received from one colleague. `suggestedAmount` pre-fills the
  picker and is never read server-side.
- **Survey responses are pseudonymous, not anonymous**, with the responder stored,
  no per-response API surface, k-anonymity above `survey.minResponsesToReveal`, and
  the response form saying so plainly. Written up as ADR-0005 (0004 was taken by the
  settings registry, which shipped first).
