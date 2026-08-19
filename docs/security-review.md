# Kudora — Security Review

**Scope:** whole repository as of 2026-08-08, plus the running local stack.
**Reviewer role:** authorised internal security review.
**Threat model:** the primary adversary is an ordinary authenticated employee, not an
external attacker. Kudora converts an internal currency into gift cards, payroll
bonuses and days off, so it is a financial-integrity system; it also authenticates
against the company's real Active Directory, so an auth defect has blast radius
outside Kudora.

---

> ## Superseded in one area — CSRF and CORS were removed
>
> This review was written on 2026-08-08 and its findings are left EXACTLY as
> they were, because a review is a record of what was true when it ran. One area
> has since changed deliberately, so read the sections below with this in mind:
>
> **The double-submit CSRF check no longer exists.** `csrf.service.ts` and the
> guard were deleted, the `kudora_csrf` cookie is no longer set, and
> `CSRF_SECRET` is gone from the environment. Everything below about B5, L10 and
> `auth.csrf.rejected` describes code that is not in the tree.
>
> **The API no longer emits CORS headers.** `CORS_ORIGINS` was removed with them.
> Cross-origin access is configured entirely in `k8s/ingress.yaml`, on the
> `kudora-api` object.
>
> What remains as the cross-site defence is the refresh cookie's
> `SameSite=Strict`, which was always the primary control. The residual risk is
> specific and accepted: `COOKIE_DOMAIN` is the registrable domain
> `tejaratshayan.com`, so the cookie reaches every subdomain, and any other
> application hosted there can drive `/auth/refresh` and `/auth/logout` for a
> signed-in user. A future review should re-open that as its own finding rather
> than treating B5 as resolved.

---

## How to read this document

The backend is being written in parallel and moved twice during this review. As of
writing, `apps/api/src/` contains config, Prisma, Redis, audit, settings, error
handling, validation, and — landing mid-review — the LDAP filter layer and the token
and CSRF services. There is still **no auth controller, no `main.ts`, no
authorization guard, no rate-limit guard, no coin-moving service and no export
path**, and `apps/web/src/` has no components. Absence of those is *not* reported as
a vulnerability.

Findings are therefore split:

- **Part A — Confirmed.** Read in the code, or reproduced against the running stack.
  Every one has a `file:line`.
- **Part B — The auth surface.** Verified where the code now exists; stated as
  requirements, with the specific trap to avoid, where it does not.
- **Part C — What is genuinely solid.** Things the team should not "fix".

**Counts (Part A):** 2 Critical · 6 High · 12 Medium · 11 Low.

> **Moving target.** The auth and LDAP layers landed *during* this review
> (`src/auth/`, `src/ldap/`). They are reviewed below and are largely very good —
> B1, B4, B5 and B6 moved from "cannot confirm" to confirmed-and-sound, with two
> residual defects (H6, L10). Anything that lands after this document is written
> has not been looked at.

Verification commands used are shown inline so each claim can be re-checked.

---

# Part A — Confirmed findings

## CRITICAL

### C1 — The AD export tool binds to the domain controller in cleartext, by IP

`infra/ldap/export-from-ad.mjs:98`, `:104`, `:105-106`

```js
 98   const host = env.LDAP_HOST_FALLBACK_IP || '10.30.30.100';
104     '-H', `ldap://${host}`,
105     '-D', env.LDAP_BIND_DN,
106     '-w', env.LDAP_BIND_PASSWORD,
```

Every other artefact in the repo insists on `ldaps://` with strict verification —
`README.md:53-56`, `docs/adr/0002`, `.env:53-54`, and the new boot guard at
`apps/api/src/config/env.schema.ts:229`. This script does the opposite: a **simple
bind (`-x`) over plaintext `ldap://` to a raw IP**, carrying the live AD service
account `a.alizadeh@tejaratshayan.com` and its password. `LDAP_URL` and
`LDAP_CA_BUNDLE` are never read; `LDAP_HOST_FALLBACK_IP` — which
`env.schema.ts:135-139` documents as *"diagnostics only… LdapService will NOT fall
back to this automatically"* — is used here as the actual connection target, and
falls back to a hardcoded literal when unset.

**Exploit (any employee):** run `pnpm ldap:export` on the corporate LAN with a
packet capture on the same segment, or ARP-spoof the path to `10.30.30.100`. LDAP
simple bind sends the DN and password as cleartext octets in the BindRequest. The
attacker recovers a **real Active Directory domain account** — not a Kudora
credential — and with it read access to the whole directory. The value at `.env:73`
is additionally a weak, keyboard-pattern password that would not survive a spray.

Secondary: `-w <password>` places the password in `argv`, readable by any local user
via `/proc/<pid>/cmdline` for the life of the process.

**Fix**
1. Use `env.LDAP_URL` (already `ldaps://PDC.tejaratshayan.com:636`), never an IP —
   the DC cert is `CN=*.tejaratshayan.com` and an IP connection fails hostname
   verification, which is the point.
2. Set `LDAPTLS_CACERT=$LDAP_CA_BUNDLE` and `LDAPTLS_REQCERT=demand` in the
   `execFileSync` env.
3. Replace `-w` with `-y <file>` pointing at a `0600` temp file, unlinked in a
   `finally`.
4. Delete the `|| '10.30.30.100'` literal and fail loudly instead.
5. Rotate `LDAP_BIND_PASSWORD` — assume it has already been on the wire.

`scripts/check-secrets.mjs` (added by this review) fails CI on exactly this pattern.

---

### C2 — `LedgerEntry` is not actually append-only

`apps/api/prisma/migrations/20260805131500_ledger_integrity_and_search/migration.sql:71-77`

ADR-0001 states the trigger *"applies to every role including superusers"* and is
the reason the ledger can be trusted as the source of truth. Two bypasses exist, one
of which was reproduced.

**Bypass 1 — `session_replication_role` (reproduced).** The triggers are created
with default enablement. Confirmed live:

```
$ docker exec kudora-postgres psql -U kudora -d kudora -tAc \
  "SELECT tgname, tgenabled FROM pg_trigger WHERE tgrelid='\"LedgerEntry\"'::regclass AND NOT tgisinternal;"
LedgerEntry_no_update|O
LedgerEntry_no_delete|O
```

`tgenabled = 'O'` (origin), not `'A'` (always). `session_replication_role = 'replica'`
therefore silences both. Reproduced inside a rolled-back transaction:

```
--- A: normal UPDATE (expect trigger to block) ---
ERROR:  LedgerEntry is append-only: UPDATE on ledger entry 019fe14d-… is not permitted.
--- B: same UPDATE with session_replication_role = replica ---
SET
UPDATE 1
--- C: DELETE with replica role ---
DELETE 1
--- D: nothing persisted ---
 ledger_rows_after: 2241
```

This requires superuser, and the application role **is** one:

```
$ docker exec kudora-postgres psql -U kudora -d kudora -tAc \
  "SELECT rolsuper, rolbypassrls, rolname FROM pg_roles WHERE rolname=current_user;"
t|t|kudora
```

Nothing in the repo creates a separate runtime role, so a deployment that follows
`.env.example` inherits this. Superuser also grants `COPY … FROM PROGRAM`, i.e. shell
on the database host.

**Bypass 2 — `TRUNCATE` (no superuser needed).** Row-level triggers do not fire for
`TRUNCATE`; the table owner can wipe the ledger. The team already knows this —
`apps/api/vitest.config.ts` and `apps/api/test/ledger/append-only.test.ts:200`
document it as a `KNOWN GAP` — but it is unmitigated in production.

**Exploit:** an admin adjustment or a compromised API process rewrites history to
credit an account, then recomputes wallet balances from the doctored ledger. The
nightly reconciliation (`ReconciliationRun`) compares wallets *against the ledger*,
so a consistent forgery reports **zero drift**. Kudos become gift cards and payroll
bonuses with no evidence.

**Fix**
1. In a new migration:
   `ALTER TABLE "LedgerEntry" ENABLE ALWAYS TRIGGER "LedgerEntry_no_update";`
   and the same for `"LedgerEntry_no_delete"`. Add both names to the `PROTECTED`
   list in `scripts/check-migrations.mjs`.
2. Add a statement-level guard: `CREATE TRIGGER … BEFORE TRUNCATE ON "LedgerEntry"
   FOR EACH STATEMENT EXECUTE FUNCTION kudora_ledger_append_only();` (the existing
   function works; `OLD` is already `COALESCE`d). The test suite will need its own
   database or a `session_replication_role` escape hatch — that is the right trade.
3. Split the database roles: a migration owner, and a runtime role that is **not**
   superuser, does not own the tables, and has `TRUNCATE` revoked on `"LedgerEntry"`.
   Once the runtime role is non-superuser, bypass 1 becomes unreachable regardless.

---

## HIGH

### H1 — Kudora login can lock every employee out of Windows, and the throttle primitive fails open

`apps/api/src/redis/redis.service.ts:83-99`, `infra/ldap/bootstrap/02-users.ldif`

Kudora verifies a password by binding to AD as that user. Every failed Kudora login
is therefore a failed AD bind that increments the real employee's `badPwdCount`. With
a typical 5-attempt lockout, roughly **360 unauthenticated HTTP requests locks all 72
employees out of Windows, Exchange and VPN** — the usernames are trivially guessable
(`firstinitial.lastname`) and are in fact committed verbatim in
`infra/ldap/bootstrap/02-users.ldif`. This is a denial-of-service against the
company, not against Kudora, and it needs no account.

The only throttle primitive that exists **fails open**:

```ts
 92       const count = await this.client.incr(full);
 …
 96       this.logger.warn({ err: error, key }, 'Rate-limit counter failed; allowing request');
 97       return 0;
```

with the rationale *"The directory itself still enforces AD lockout policy
underneath."* For a generic API throttle, failing open is a defensible call. For the
limiter that protects **other people's AD accounts**, AD lockout is the damage, not
the backstop. And per H4 an attacker on the LAN can reach this Redis unauthenticated
and `FLUSHALL` it, deliberately triggering the fail-open path.

**Fix**
- Separate `incrementWindow` into a best-effort cache limiter and a
  **fail-closed credential limiter** that returns `DEPENDENCY_UNAVAILABLE` (503)
  when the counter is unreachable, plus a small in-process LRU fallback so a Redis
  blip does not take login down entirely.
- Throttle **before** touching AD, on `(username)` and `(ip)` independently, with a
  budget strictly below the AD lockout threshold (e.g. 3 per 15 min per username).
- Track a "this username is being sprayed" signal and serve a constant-time failure
  without contacting AD at all once tripped.
- Alert on `auth.login.rate_limited` — the audit action already exists at
  `apps/api/src/audit/audit.service.ts:22`.

---

### H2 — Voucher codes default to `Math.random`

`packages/shared/src/rules/cafe.ts:106-115`

```ts
106 export function generateVoucherCode(
107   length: number = CAFE_DEFAULTS.voucherCodeLength,
108   rng: () => number = Math.random,
109 ): string {
```

The doc comment says *"production passes a CSPRNG"*, but the default is not one and
nothing enforces the promise. `Math.random` in V8 is xorshift128+: its full 128-bit
state is recoverable from a short run of consecutive outputs, after which all
subsequent outputs are deterministic.

**Exploit (any employee):** buy three or four of your own coffees. Each voucher
consumes 8 draws from the shared stream, so ~32 observed outputs are enough to solve
for the state. From then on you can predict every voucher code the process issues —
walk to the counter and claim colleagues' coffees, paid for out of *their* earned
balance. The 15-minute TTL does not help: prediction is instant.

The only current caller is `apps/api/prisma/seed.ts:704`, which passes the seeded
`mulberry32`, so all seeded voucher codes are derivable from a constant in the repo.
Harmless in dev; a live-voucher giveaway if the seed is ever run in a shared
environment.

On entropy specifically: **40 bits is genuinely sufficient here.** With a 15-minute
TTL and at most a few hundred live vouchers, blind-guess probability per attempt is
~10⁻⁷, and a rate limit on the burn endpoint closes it entirely. The problem is
purely the source, not the length.

**Fix**
- Make `rng` required, or default it to
  `() => crypto.getRandomValues(new Uint32Array(1))[0] / 2**32`.
- Better: generate bytes directly and index the alphabet — 32 divides 256, so
  `crypto.randomBytes(n)` with `byte % 32` is unbiased here (document *why*, so a
  future alphabet change does not silently introduce modulo bias).
- Add a unit test asserting the production issuance path does not use `Math.random`.

---

### H3 — The anti-trading pair cap has a read-modify-write race and no database backstop

`packages/shared/src/rules/anti-trading.ts:82-88`; `apps/api/prisma/schema.prisma:729-752`;
`apps/api/src/prisma/prisma.service.ts:100-110`

`applyPairCap` must read `alreadySpendable` before it can split face value into
spendable and forfeited. Two concurrent sends A→B both read the same value and both
credit the full amount.

Unlike wallet balances — which have a real backstop in
`Wallet_balances_non_negative` — **there is no constraint anywhere enforcing
`PairCredit.spendableTotal <= cap`**, and there cannot be a simple one, because the
cap lives in the admin-editable `Setting` table. Confirmed: the only CHECK
constraints in the database are on `Recognition`, `Wallet` and
`LedgerEntry_delta_meaningful` (`pg_constraint` query, see L2). The cap is enforced
*only* by service-layer arithmetic.

The new `withCoinLock` helper is excellent but **locks `Wallet` rows only**:

```sql
104           FROM "Wallet"
105           WHERE "periodId" = …::uuid AND "userId" IN (…)
108           FOR UPDATE
```

`PairCredit` is not in the lock set. Neither is `RedemptionVoucher` nor
`Reward.stock`.

**Exploit:** a colluding pair fires N simultaneous sends at season start (two browser
tabs is enough; a script is trivial). Each read sees `spendableTotal = 0`, each
credits full value, and the entire anti-trading design — the single mechanism that
makes reciprocal gifting worthless — is defeated. The payoff is gift cards and
payroll bonuses. Note the seed's own `verify()` at `apps/api/prisma/seed.ts:781`
asserts this invariant, so a breach is detectable *after the money has moved*.

**Fix**
- Claim headroom atomically in one statement rather than read-then-write:
  ```sql
  INSERT INTO "PairCredit" (…, "receivedTotal", "spendableTotal", "forfeitedTotal", …)
  VALUES (…)
  ON CONFLICT ("receiverId","senderId","seasonId") DO UPDATE
  SET "spendableTotal" = LEAST($cap, "PairCredit"."spendableTotal" + $face)
  RETURNING "spendableTotal" - $priorSpendable AS credited;
  ```
  and derive `spendable`/`forfeited` from `RETURNING`, so the split is decided by
  Postgres under the row lock, not by the application.
- Extend `withCoinLock` to accept the pair rows, voucher and reward rows it must
  serialise, or rename it so its actual scope is not over-read.
- Promote the seed's `verify()` pair-cap query into the nightly reconciliation job.

---

### H4 — The dev stack is published on `0.0.0.0`; Redis is reachable from the corporate LAN with no password

`docker-compose.yml:42`, `:71`, `:114-115`

All port mappings omit a bind address, so Docker publishes on every interface.
Confirmed against the host's LAN address `10.200.200.12`:

```
--- redis on LAN IP (no password configured) ---
+PONG
redis_version:8.10.0
--- postgres on LAN IP ---
TCP-OPEN
```

Redis has **no `requirepass`** (`docker-compose.yml:65-69`) and answered a command
from a non-loopback address. Postgres is open on the LAN with `kudora:kudora`.

**Exploit (anyone on the corporate network — no Kudora account needed):**
- `FLUSHALL` destroys the BullMQ queues: lost monthly allowance grants, and the
  voucher-expiry sweep never runs, so café holds are never released and users lose
  earned balance permanently.
- Deleting rate-limit keys, or taking Redis down, triggers the fail-open path in H1.
- Read cached directory data — `LDAP_CACHE_TTL=300` means AD reads are cached in
  Redis, so employee records sit there in plaintext.
- `CONFIG SET dir` / `dbfilename` is a well-known primitive for writing an
  `authorized_keys` file as the Redis user.

Trivial local credentials are fine for a laptop. Publishing them to a corporate
network is not, and the README's *"Ports are non-default deliberately"* rationale is
about collision avoidance, not access control.

**Fix**
- Prefix every mapping with `127.0.0.1:` — e.g. `'127.0.0.1:${POSTGRES_PORT:-5432}:5432'`.
  One character per line, no behaviour change for developers.
- Set `--requirepass ${REDIS_PASSWORD}` and put credentials in `REDIS_URL`.
- Add production guards to `env.schema.ts:229`: reject `REDIS_URL` without
  credentials, and reject `POSTGRES_PASSWORD` values from a weak list, when
  `NODE_ENV=production`.

---

### H5 — The offline directory serves 72 real employees' PII on the LAN behind a published default password

`docker-compose.yml:106`, `:114`; `infra/ldap/bootstrap/02-users.ldif`

`.env` defines no `LDAP_PORT`/`LDAPS_PORT`, so compose falls back to the standard
`389`/`636` — not the non-default ports the README promises. The container is
currently running. Confirmed from the LAN address:

```
$ ldapsearch -x -H ldap://10.200.200.12:389 -D "cn=admin,dc=kudora,dc=local" \
    -w adminpassword -b "ou=people,dc=kudora,dc=local" "(uid=a.alizadeh)" cn mail title
dn: uid=a.alizadeh,ou=people,dc=kudora,dc=local
cn: Amin Alizadeh Maleki
mail: A.Alizadeh@tejaratshayan.com
title: Backend Developer
```

Anonymous bind is refused (good), but `adminpassword` is the documented default in
`.env.example:88` and is hardcoded as the compose fallback. All 72 real employees are
present with real names, corporate email addresses, job titles, departments and the
complete reporting line — the company org chart, served on the standard LDAP port to
the whole network.

**Fix**
- Bind to `127.0.0.1` (H4) and set a generated `OFFLINE_LDAP_ADMIN_PASSWORD`.
- Set `LDAP_PORT=1389` / `LDAPS_PORT=1636` in `.env` so the README's promise holds.
- Stop the container when not working offline; `--profile ldap` already makes it
  opt-in, so this is drift rather than design.

---

### H6 — Refresh-token rotation is not atomic, so two concurrent refreshes both succeed

`apps/api/src/auth/token.service.ts:180-215` (`rotate`), `:160-175` (`findRefreshToken`)

The rotation flow is: `findRefreshToken` reads the row and the caller checks
`revokedAt`, then `rotate` opens a transaction that creates the successor and
**unconditionally** updates the old row:

```ts
      await tx.refreshToken.update({
        where: { id: input.currentId },
        data: { revokedAt: new Date(), replacedBy: next.id },
      });
```

Nothing locks the current row and nothing makes the revoke conditional on it still
being live. Two requests presenting the *same* refresh token concurrently both read
`revokedAt: null`, both create a successor, and both write the revoke. The result is
**two live refresh tokens minted from one** — precisely the state the class comment
(`:186-190`) says is impossible, and the state replay detection exists to catch.

**Exploit:** an attacker who has captured a refresh token (XSS on a subdomain, a
shared machine, a proxy log) races the legitimate user's next refresh. Both succeed,
neither is flagged, and the attacker now holds a valid chain in a family that was
never revoked — indefinitely renewable at 30-day TTL. Replay detection never fires
because the tell-tale "presented an already-revoked token" condition never occurs.

**Fix:** make the revoke the concurrency control rather than a bookkeeping write.

```ts
const revoked = await tx.refreshToken.updateMany({
  where: { id: input.currentId, revokedAt: null },   // conditional
  data: { revokedAt: new Date(), replacedBy: next.id },
});
if (revoked.count !== 1) throw new AppException('TOKEN_REPLAYED', …);
```

and let the thrown error roll the transaction back, so the loser mints nothing.
Then treat `count !== 1` as a genuine replay: revoke the family and audit
`auth.token.replay_detected`. Equivalently, `SELECT … FOR UPDATE` the row at the top
of the transaction and re-check `revokedAt` inside it.

Related, smaller: `findRefreshToken` (`:160-175`) returns `expiresAt` but never
checks it, so the expiry decision lives entirely in the caller. Given the
consequences, reject expired rows in the lookup as well — defence in depth costs one
line here.

---

## MEDIUM

### M1 — The error taxonomy leaks whether an AD account exists and whether it is disabled

`apps/api/src/common/errors.ts:15-17`, `:44-46`

```ts
15  'INVALID_CREDENTIALS',
16  'ACCOUNT_DISABLED',
17  'ACCOUNT_UNKNOWN',
…
44  INVALID_CREDENTIALS: HttpStatus.UNAUTHORIZED,   // 401
45  ACCOUNT_DISABLED:    HttpStatus.FORBIDDEN,      // 403
46  ACCOUNT_UNKNOWN:     HttpStatus.UNAUTHORIZED,   // 401
```

Three distinct outcomes, and `ACCOUNT_DISABLED` carries a **different HTTP status**,
so the oracle survives even if the response bodies were identical. An unauthenticated
attacker can enumerate which of 72 guessed `sAMAccountName`s exist and which are
active — then aim H1's lockout attack at exactly the real ones, or use "recently
disabled" as leaver intelligence.

**Fix:** keep the three codes for the audit log and internal metrics, but have the
login route return a single `INVALID_CREDENTIALS` / 401 for all three, with
constant-ish timing (do not short-circuit before the AD round trip on unknown users).
`FEATURE_DISABLED → 404` at `errors.ts:64-68` already shows the team understands
this pattern; apply the same reasoning here.

### M2 — `withCoinLock` locks nothing when the wallet row does not exist yet

`apps/api/src/prisma/prisma.service.ts:100-110`

`SELECT … FROM "Wallet" WHERE "periodId" = … AND "userId" IN (…) FOR UPDATE` locks
*matching rows*. If a user has no wallet row for the current period — their first
send of the month, or a recipient who has never received in this period — the query
matches zero rows and takes **zero locks**, while the surrounding transaction happily
proceeds. The unique constraint will catch a duplicate `create`, but the
*affordability decision* was made unserialised, which is exactly what the helper's
doc comment (`:74-90`) says it prevents.

**Fix:** ensure the wallet rows exist before locking — `INSERT … ON CONFLICT DO
NOTHING` for every `userId` in the lock set, then `FOR UPDATE` — or lock the `User`
rows (which always exist) instead. Add a test that races two first-of-month sends.

### M3 — Two contradictory models of a "held" coin

`apps/api/prisma/schema.prisma:358-359` vs `apps/api/prisma/seed.ts:713`

The schema says `heldBalance` reserves coins and *"Spendable = earnedBalance −
heldBalance"*, backed by `Wallet_held_within_earned`. `checkCafePurchase`
(`packages/shared/src/rules/cafe.ts:56-58`) assumes the same. But the seed models a
hold as a **negative `EARNED` ledger delta** and never sets `heldBalance`, so
`earnedBalance` already excludes it.

Both are internally consistent; together they double-count. If the API implements the
schema's model while reconciliation replays the ledger, every open café voucher shows
as drift equal to its cost — or, worse, a user is allowed to spend held coins
because one layer subtracted and the other did not.

**Fix:** pick one and write it down in ADR-0001. Recommended: keep `REDEEM_HOLD` as a
negative `EARNED` delta (it is the auditable version, and `REDEEM` as a zero-delta
close then makes sense), and either delete `heldBalance` or redefine it as a
*derived* mirror with a reconciliation check — not a second source of truth.

### M4 — The ledger's "hard guard" does not cover a retried send, and `IdempotencyKey` uniqueness is too narrow

`apps/api/prisma/schema.prisma:426`, `:447`

ADR-0001 calls `@@unique([userId, type, refType, refId])` *"the backstop behind the
Idempotency-Key header"*. Two problems.

First, Postgres treats NULLs as distinct by default. Confirmed:

```
LedgerEntry_userId_type_refType_refId_key … nulls_not_distinct=false
```

So any entry with a NULL `refType`/`refId` — `ADMIN_ADJUST` in particular — can be
posted without limit.

Second and more important: a **retried send generates a new `Recognition.id`**, so
`refId` differs and the constraint never fires. The constraint prevents re-posting
*the same* recognition; it does nothing about a duplicate. Real idempotency rests
entirely on `IdempotencyKey`, whose unique key is `(userId, key)` — it stores
`endpoint` and `requestHash` but does not constrain on them, so a client reusing one
key with a different body, or on a different endpoint, must be explicitly rejected in
code or it will be served a cached response for the wrong operation.

**Fix:** derive `Recognition.id` (or a synthetic `refId`) deterministically from the
idempotency key so retries collide as ADR-0001 intends; add `NULLS NOT DISTINCT` to
the ledger index; and return `409 CONFLICT` when a replayed key's `endpoint` or
`requestHash` differs from the stored row rather than replaying the cached response.
`IdempotencyKey` also has no TTL/sweep — add one.

### M5 — The audit log is mutable

`apps/api/prisma/schema.prisma:960-979`

`AuditLog` records impersonation, role changes, failed logins and refresh-token
replay — the evidence you need precisely when someone with database access is the
suspect — and has no append-only trigger, unlike `LedgerEntry`. The brief requires
impersonation to be "fully audited"; an audit trail the actor can edit is not one.

**Fix:** apply the same `ENABLE ALWAYS` trigger pattern from C2 to `AuditLog`. Also
add `impersonation.ended` to `AUDIT_ACTIONS` (`apps/api/src/audit/audit.service.ts:34`
has only `impersonationStarted`), and enforce at the guard level that every mutating
request made while impersonating carries `onBehalfOfId` — a convention here will not
survive contact with a deadline.

### M6 — Secrets are freely reachable from the config object, with no log redaction anywhere

`apps/api/src/config/config.service.ts:34`, `:102`

`get raw()` returns the whole parsed `Env` — including `LDAP_BIND_PASSWORD`,
`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `CSRF_SECRET` — and `get ldap()` returns
`bindPassword` as a plain string on a plain object. `.env:12` sets `LOG_LEVEL=debug`.
`AllExceptionsFilter` logs `{ err: exception, path: request.url }`
(`all-exceptions.filter.ts:105-108`), and `request.url` includes the query string.

One `logger.debug({ config })` during an incident, or one error object that happens to
carry a config reference, writes the live AD password into the logs.

**Fix:** wrap secret values in a branded type whose `toJSON()` and
`[util.inspect.custom]` return `'[redacted]'`; configure pino `redact` for
`*.bindPassword`, `*.password`, `*.secret`, `req.headers.authorization`,
`req.headers.cookie`, `res.headers["set-cookie"]`; and strip the query string before
logging `request.url`.

### M7 — Seasons have no coverage, overlap or single-active guarantee, and the pair cap is scoped by season

`apps/api/prisma/schema.prisma:786-799`; `apps/api/prisma/seed.ts:428-429`

`Season` is an ordinary table: nothing enforces that exactly one season is active,
that ranges do not overlap, or that every instant is covered. The pair cap is scoped
per season, so season boundaries *are* the cap.

`seasonIdFor` silently falls back to the last season for any uncovered date:

```ts
429     SEASONS.find((s) => at >= s.startsAt && at <= s.endsAt)?.id ?? SEASONS[SEASONS.length - 1]!.id;
```

**Exploit:** an HR admin who creates a new season — or a rollover job that fires
early — resets every pair cap company-wide, re-opening the arbitrage H3 protects.
Two overlapping active seasons make cap scoping non-deterministic.

**Fix:** `EXCLUDE USING gist (tstzrange("startsAt","endsAt") WITH &&)`; a partial
unique index `ON "Season" ((true)) WHERE "isActive"`; and make "no season covers now"
a hard error in the API, never a fallback. Also make season creation an audited,
`SUPER_ADMIN`-only action.

### M8 — `LedgerEntry.actorId` is untyped text with no foreign key

`apps/api/prisma/schema.prisma:419`

```prisma
419   actorId      String? // set when an admin caused someone else's movement @db.Uuid
```

The `@db.Uuid` attribute is inside the `//` comment, so Prisma never applied it.
Confirmed in the live database: `actorId | text`. There is also no FK to `User`.

`actorId` is the field that says *which admin moved someone else's money*. As text
with no referential integrity it can hold an arbitrary string and cannot be joined
reliably.

**Fix:** move the attribute out of the comment and add
`actor User? @relation("LedgerActor", fields: [actorId], references: [id])`, with a
migration that casts existing values. Same class of typo is worth grepping for
elsewhere in the schema.

### M9 — 72 real employees' PII is committed to the repository

`infra/ldap/bootstrap/02-users.ldif` (72 entries), `03-groups.ldif`

Full names, corporate email addresses, job titles, canonical departments and the
complete manager chain — plus `userPassword: kudora123` on every entry. `git status`
confirms these files are untracked-but-not-ignored, i.e. they will be committed on the
next `git add .`. Nothing is in history yet (the repo has zero commits), so this is
cheap to fix *now* and expensive later.

If this repo is ever pushed to a hosted remote, mirrored, or shared with a
contractor, that is the company org chart.

**Fix:** treat the bootstrap LDIF as generated, not source — gitignore
`infra/ldap/bootstrap/0*.ldif` and keep `export-from-ad.mjs` as the reproducible
generator (`pnpm ldap:export`). If a committed fixture is genuinely needed for CI,
generate a **synthetic** roster that preserves the *shape* the README cares about
(long Persian names, department skew, 11% photo coverage, one user with no mail)
without real identities.

### M10 — A named personal account is hardcoded as SUPER_ADMIN

`infra/ldap/export-from-ad.mjs:271`, `docker-compose.yml:128`

```js
271     ['kudora-super-admins', 'SUPER_ADMIN', employees.filter((u) => u.uid === 'a.alizadeh')],
```

ADR-0002 closes with *"The bind account is temporary and must remain swappable via
env alone."* The same personal account is baked into role assignment in committed
source, and again into the compose healthcheck. Anyone regenerating the offline
directory grants `SUPER_ADMIN` to that DN, and `RoleMapping` maps group DNs to roles.

**Fix:** read it from `KUDORA_BOOTSTRAP_ADMIN_UID`, empty by default, and emit no
`kudora-super-admins` group when unset. Use a generic filter in the healthcheck
(`(objectClass=inetOrgPerson)` with a count) rather than a person's name.

### M11 — The CAFE_OPERATOR authentication path is undefined

`apps/api/prisma/seed.ts:638-654`; `README.md:151-153`

The seed creates `cafe.counter` with `ldapUid: 'seed-guid-cafe-counter'`, no email,
and a `dc=kudora,dc=local` DN. But Kudora authenticates only against AD, and
`export-from-ad.mjs:127-130` deliberately excludes service accounts. So either a
shared AD credential lives on the counter tablet — in which case
`RedemptionVoucher.redeemedById` is always the same account and the README's *"Every
burn records which operator did it, so counter disputes are resolvable"* is false —
or a second, non-AD login path exists that must be hardened as carefully as the first.

**Fix:** decide explicitly and write it in an ADR. Preferred: per-barista AD accounts
in a `kudora-cafe-operators` group mapped through `RoleMapping`, a short session TTL
on the shared device, and a device-bound refresh token so a stolen counter cookie
does not travel. Whatever is chosen, `CAFE_OPERATOR` must be enforced as an allowlist
of exactly one endpoint (burn), not as a deny-list.

### M12 — The production guards only fire when `NODE_ENV=production`

`apps/api/src/config/env.schema.ts:229-262`; `.env.example:81-95`

`productionGuardViolations` is genuinely good — it blocks `DEV_AUTH_BYPASS`,
`COOKIE_SECURE=false`, non-`ldaps://`, placeholder secrets,
`LDAP_TLS_REJECT_UNAUTHORIZED=false`, a missing CA bundle and plaintext CORS origins.
Three residual gaps:

1. It is **keyed off `NODE_ENV` alone**, and `NODE_ENV` defaults to `development`
   (`:88`). A staging box deployed without setting it gets none of these checks —
   the configuration fails *open*. Prefer an explicit `KUDORA_DEPLOYMENT`
   (`local | staging | production`) that has no safe default, or invert the logic so
   the dev-only settings require `ALLOW_INSECURE_DEV=true`.
2. Placeholder detection is substring matching on `dev-only` / `change-me`
   (`:218-222`). `.env.example:84-85` ships secrets long enough to pass
   `min(32)`; any *other* weak secret passes too. Require base64 decoding to ≥32
   bytes, or a Shannon-entropy floor.
3. `COOKIE_DOMAIN` is unguarded. Set to `tejaratshayan.com` it would send the refresh
   cookie to every internal site on the domain. Reject a value that is a registrable
   suffix of, rather than equal to, the `WEB_URL` host.

Also: `.env.example` itself ships `DEV_AUTH_BYPASS=true` and `COOKIE_SECURE=false`,
and `README.md:18` tells people to `cp .env.example .env`. Flip the template's
defaults to the safe values and document how to enable the bypass locally.

---

## LOW

**L1 — Three unique constraints are `NULLS DISTINCT` where they should not be.**
Confirmed via `pg_index.indnullsnotdistinct = false` on
`RedemptionCap_userId_departmentId_key`, `AllowanceRule_departmentId_role_key` and
`UserBadge_userId_badgeId_seasonId_key` (`schema.prisma:766`, `:402`, `:830`). So
multiple per-user redemption caps (`departmentId` NULL) can coexist — which one wins
depends on query order — multiple global allowance rules can coexist, and a
non-season badge can be awarded repeatedly. *Fix:* add `NULLS NOT DISTINCT`, or
replace each with paired partial unique indexes.

**L2 — Nothing constrains a ledger entry's sign or wallet against its type.**
`LedgerEntry_delta_meaningful` is the only ledger CHECK. A bug could post `SEND` as
`+100` on `EARNED` and Postgres would accept it, defeating the "belt and braces
behind the service layer" the migration claims
(`…131500_ledger_integrity_and_search/migration.sql:29-30`). *Fix:* add a CHECK
enumerating the legal `(type, wallet, sign(delta))` triples — it is a dozen lines and
covers exactly the "create Kudos from nothing" and "move earned back into giving"
threats.

**L3 — `incrementWindow` is a non-atomic fixed window.** `redis.service.ts:92-93`:
`INCR` then a separate `EXPIRE`. If the `EXPIRE` fails, the key never expires and the
user is locked out forever; a fixed window also permits 2× the limit across a
boundary. *Fix:* one Lua script, or a sliding window via sorted set.

**L4 — Voucher code ergonomics and normalisation.** `packages/shared/src/rules/cafe.ts:30`
includes `*` and `~` in the alphabet: awkward on a phone keypad at a counter, and `*`
is both the LDAP wildcard and a SQL `LIKE` metacharacter — so any future lookup that
is not an exact equality match becomes an enumeration primitive. `formatVoucherCode`
inserts a hyphen (`HX*6-TNVS`), so the burn endpoint **must** normalise (strip
separators, uppercase) before the exact-match lookup. *Fix:* drop `*` and `~` for two
more digits or accept a 30-symbol alphabet (39 bits, still ample), and normalise on
input.

**L5 — Internal topology hardcoded.** `infra/ldap/export-from-ad.mjs:98` embeds
`10.30.30.100` as a literal default; the DC hostname and IP also appear in `.env`
comments. Remove the literal and fail loudly (see C1).

**L6 — `.env.example` and `docker-compose.yml` disagree on variable names.** The
template documents `LDAP_ADMIN_PASSWORD` / `LDAP_CONFIG_PASSWORD` / `LDAP_DOMAIN`
(`.env.example:87-89`) but compose reads `OFFLINE_LDAP_ADMIN_PASSWORD` /
`OFFLINE_LDAP_CONFIG_PASSWORD` / `OFFLINE_LDAP_DOMAIN` (`docker-compose.yml:105-107`).
Setting the documented variable silently does nothing, which is why the running
container uses the published default (H5). *Fix:* align the names in `.env.example`.

**L7 — Credentials in process arguments.** `docker-compose.yml:127` puts the LDAP
admin password in the healthcheck command, visible to any local docker user via
`docker inspect`. Same class as the `-w` issue in C1. Low locally; do not carry the
pattern into deployment manifests.

**L8 — The app connects as the schema owner, with no statement timeouts.** One
`DATABASE_URL` serves both `prisma migrate` and the runtime
(`apps/api/src/prisma/prisma.service.ts:44-56`), so the app can `TRUNCATE` and
`ALTER TABLE … DISABLE TRIGGER` — the unconditional half of C2. The pool also sets no
`statement_timeout` or `idle_in_transaction_session_timeout`, so one stuck
`FOR UPDATE` transaction blocks every send. *Fix:* separate migration and runtime
roles, and extend the pool `options` to
`'-c timezone=UTC -c statement_timeout=15s -c idle_in_transaction_session_timeout=30s'`.

**L9 — One-second gap between seasons.** `apps/api/prisma/seed.ts:417-419` ends
seasons at `23:59:59.000Z` while the next starts `00:00:00.000Z`, so any instant in
that final second matches no season and hits the fallback at `:429`, misattributing a
recognition to the wrong cap bucket. *Fix:* half-open ranges (`>= startsAt AND <
endsAt`), which the `tstzrange` exclusion constraint in M7 gives you anyway.

**L10 — The CSRF token is not bound to a session.** `apps/api/src/auth/csrf.service.ts:44-52`
issues a signed, nonce-bearing, expiring token — a correct stateless double-submit,
and better than most implementations. But the token is not tied to a user or refresh
family, so *any* valid token this server issued satisfies the signature check. The
service's own header comment names subdomain cookie-tossing as the threat model, and
that is exactly the case where an attacker can write the victim's CSRF cookie and
supply a matching header from a token minted by their own session. *Fix:* include the
refresh `familyId` (or user id) in the HMAC input and verify it against the presented
refresh cookie.

**L11 — `escapeDnValue` omits NUL and CR/LF.** `apps/api/src/ldap/ldap-filter.ts:52-58`
escapes the RFC 4514 special characters but not `\x00`, `\r` or `\n`. Not currently
reachable — the only DN values come from AD itself — but the filter-escaping sibling
handles the full byte range and this one should match. *Fix:* hex-escape any byte
outside printable ASCII, as `escapeFilterValue` already does.


---

# Part B — Auth surface: verified where it exists, open where it does not

Four of these were open questions when the review began and were answered by code
that landed during it — those are marked **RESOLVED** and were read, not assumed. The
rest have no implementation yet and are stated as **requirements to verify**, each
naming the specific trap. Nothing here is reported as a vulnerability on the grounds
of not existing.

Still absent at the time of writing: the auth controller, `main.ts`, the
authorization guard, the rate-limit guard, every coin-moving service, the export
path, and all web components. NestJS is also not yet declared in
`apps/api/package.json` dependencies despite being imported.

**B1 — LDAP filter injection. → RESOLVED, verified.** `apps/api/src/ldap/ldap-filter.ts`
landed during the review and is correct. `escapeFilterValue` escapes the five RFC 4515
characters *and* hex-escapes every byte outside printable ASCII, working on UTF-8
bytes rather than JS characters — which is both the RFC-correct behaviour and the
thing that makes Persian names match at all. `buildFilter` uses
`template.split(PLACEHOLDER).join(escaped)`, which sidesteps the trap that
`String.prototype.replace` interprets `$&`, `` $` `` and `$1` in the *replacement*
string — a username of `` $` `` would otherwise have injected the preceding filter
text. `assertUsableSamAccountName` additionally rejects characters AD forbids before
any network call, keeping probe traffic off the DC. `NOT_DISABLED_CLAUSE` uses the
`1.2.840.113556.1.4.803` bitwise-AND rule, so a disabled leaver cannot log in.

Still to verify in `ldap.service.ts`: that **every** filter in the codebase is built
through `buildFilter`/`and()` and none is assembled by concatenation, and that
authentication is the *user's own* bind succeeding — never "the search returned ≥1
entry", since the search runs as the bind account.

**B2 — LDAPS/TLS.** Verify the client passes the CA bundle from
`readCaBundle()` (`load-env.ts:104-117`), sets `rejectUnauthorized: true`, connects by
hostname (never `LDAP_HOST_FALLBACK_IP` — see C1), and does not disable
`checkServerIdentity`. The boot guard already blocks the config-level mistakes.

**B3 — Passwords.** Verify the user's password is never written to the database, never
placed in an `AuditLog.before/after` payload, never logged, and is zeroed/dereferenced
promptly. `AuditService.record` takes free-form `before`/`after` JSON — define an
allowlist rather than trusting call sites.

**B4 — Refresh tokens. → LARGELY RESOLVED; one defect (H6).**
`apps/api/src/auth/token.service.ts` stores 48 CSPRNG bytes as an **HMAC** keyed with
`JWT_REFRESH_SECRET` rather than a bare hash, so a read-only database leak alone
cannot be turned into a table of live sessions. The raw token never persists,
`revokeFamily` and `revokeAllForUser` exist, and rotation links `replacedBy` inside a
transaction. The rotation transaction is **not** race-safe — see **H6**, which is the
one thing to fix here. Still to verify in the (not yet written) refresh controller:
that presenting a revoked or expired token actually calls `revokeFamily` and audits
`auth.token.replay_detected`.

**B5 — CSRF. → RESOLVED, verified.** `apps/api/src/auth/csrf.service.ts` implements a
*signed* double-submit: nonce + issued-at + HMAC, compared with `timingSafeEqual`,
with both an expiry and a future-dated rejection. Signing is what makes it more than
"cookie equals header", which any attacker who can write a cookie satisfies trivially.
One defence-in-depth gap at **L10** (the token is not bound to a session). Verify the
guard is actually applied to `/auth/refresh` and `/auth/logout` and that
`auth.csrf.rejected` is audited.

**B6 — JWT algorithm pinning. → RESOLVED, verified.**
`token.service.ts:98-104` passes an explicit `algorithms: ['HS256']` allowlist to
`jwtVerify` and checks `issuer` and `audience`, closing the `alg: none` and
HS256/RS256-confusion families. Access and refresh secrets are distinct in `.env`.
The design decision worth calling out as correct: the access token carries **identity,
never authority** — roles are resolved from the database per request, so a demoted
admin loses admin rights immediately rather than at the 15-minute token boundary.

**B7 — Authorization and IDOR.** Verify a deny-by-default global guard with explicit
per-route roles; that no endpoint accepts a role, `userId` or `onBehalfOfId` from the
client; that `Recognition.visibility = PRIVATE` is filtered in the **query**, not
after fetch; that `User.hideFromLeaderboard` is honoured in the leaderboard query,
the snapshot job *and* the relationship graph; and that wallet, ledger, notification
and redemption reads are always scoped to the caller. `CAFE_OPERATOR` must be an
allowlist of exactly one endpoint.

**B8 — Impersonation.** Verify it is `SUPER_ADMIN`-only, cannot target another admin
(no privilege escalation), is time-boxed, cannot itself start a nested impersonation,
and that every write during the session carries `onBehalfOfId` (see M5).

**B9 — Locking for the remaining money paths.** `withCoinLock` exists and is good;
verify it is actually *used* by send, redemption, voucher burn and the rollover job,
and see M2/H3 for what it does not currently cover. The café burn must be a
conditional `UPDATE "RedemptionVoucher" SET "redeemedAt" = now() WHERE id = $1 AND
"redeemedAt" IS NULL` with a row-count check — `isVoucherBurnable`
(`cafe.ts:145-149`) correctly documents itself as advisory only. Stock decrement needs
`UPDATE "Reward" SET stock = stock - 1 WHERE id = $1 AND stock > 0`, plus a
`stock >= 0` CHECK.

**B10 — Input handling and output encoding.** No `dangerouslySetInnerHTML` or
`innerHTML` exists in `apps/web/src` today. Verify messages, comments and
`counterNote` are rendered as text nodes; verify the blocked-word filter is not the
only sanitisation. There is no CSV/XLSX export yet — when it lands, prefix any cell
beginning with `= + - @ TAB CR` with a `'` to prevent formula injection, since a
recognition message starting with `=` becomes a live formula in Excel.

**B11 — Rate limiting.** Nothing is wired yet. Needed on: login (see H1), token
refresh, send, search/autocomplete, and the voucher-burn endpoint (which is the
control that makes 40-bit codes safe — see H2).

**B12 — PII exposure by role.** Verify what an ordinary employee can read versus an
admin: the directory sync stores titles, departments and manager chains for 72 real
people. Check search/autocomplete does not return inactive or out-of-scope users,
that the relationship graph respects `hideFromLeaderboard`, and that error `details`
never echoes another user's attributes.

---

# Part C — What is genuinely solid

Do not "fix" these.

**Secret hygiene is correct.** Verified with `git check-ignore -v`: `.env` is ignored
by `.gitignore:3`, and `.env.example` is rescued by `!.env.example` on line 5, which
correctly overrides `.env.*` on line 4 — negation order matters and this one is right.
No private key material anywhere in the tree (grep for PEM headers: clean).
`infra/ldap/ca/` contains only `.gitkeep` and `tejaratshayan-ca-bundle.crt`
(`CN=Tejaratshayan-Root-CA`, self-signed, valid to 2035) — a public CA certificate,
correctly committed, with nothing private beside it. No real credential appears in
`.env.example`; its LDAP values belong to the offline container. The repo has zero
commits, so nothing is in history.

**No SQL injection anywhere.** Every `$queryRawUnsafe` / `$executeRawUnsafe` call —
`seed.ts:765,796,807`, `test/setup/db.ts:30,56`, `test/setup/global-setup.ts:71,94` —
is a constant string, or a list of identifiers read from `pg_tables` and quoted. No
user input reaches raw SQL. (Still worth switching to `$queryRaw` so the unsafe
variant stays greppable.) `withCoinLock` correctly uses `Prisma.sql` / `Prisma.join`
with parameter binding.

**LDIF emission is not injectable.** `export-from-ad.mjs:180-186` tests
`/[^\x20-\x7e]/`, which catches `\n` and `\r`, so a hostile AD attribute value is
base64-encoded rather than breaking out into new attributes or entries. This is easy
to get wrong and it is right here.

**The row-locking helper is well designed.** `prisma.service.ts:74-127` takes real
`FOR UPDATE` locks, in deterministic `userId` order to make deadlocks impossible
rather than rare, and the comment explains precisely why the optimistic `version`
counter is insufficient. The advisory-lock helper for cluster singletons, returning
`null` rather than queueing, is the right call for a nightly job.

**Error handling does not leak.** `all-exceptions.filter.ts` maps Prisma error codes
to generic messages, never returns a stack trace or SQL fragment, and logs 5xx with a
request id while keeping 4xx at debug. One envelope shape for the whole API.
`FEATURE_DISABLED → 404` so the dev-bypass route cannot announce itself.

**The boot-time production guard is unusually thorough.** `env.schema.ts:229-262`
blocks the six configurations that would each be individually fatal, and
`config.service.ts:82-88` hard-wires `devAuthBypass` to false outside development as
defence in depth. See M12 for the residual gaps, but the shape is right.

**The test harness is careful about destruction.** `test/setup/env.ts:27-59` refuses
to run unless `TEST_DATABASE_URL` provably names a `_test` database distinct from dev
and shadow, and `global-setup.ts:65-100` asserts the load-bearing raw-SQL objects
exist before any integrity test is trusted — so a migration that half-applied cannot
make the suite pass vacuously. The append-only test already documents the `TRUNCATE`
gap honestly rather than hiding it.

**The timestamptz migration is correct**, and `scripts/check-migrations.mjs:33-36`
fails CI if a future one omits `USING … AT TIME ZONE 'UTC'`. Voucher expiry
correctness is a security property here, not just a bug class.

**The anti-trading design is the right call.** Removing the payoff rather than
policing the behaviour is materially better than reciprocity detection, and keeping
detection advisory-only is the correct relegation. `applyPairCap` is small, total, and
its guarantees are tested. The weakness is enforcement under concurrency (H3), not the
design.

**The LDAP filter layer is exemplary.** `apps/api/src/ldap/ldap-filter.ts` gets RFC
4515 escaping right at the byte level, chooses `split`/`join` over `String.replace`
(avoiding the `$&` replacement-pattern trap that catches most implementations),
rejects AD-illegal usernames before the network call, and handles the
`userAccountControl` bit-flag correctly so disabled leavers cannot authenticate. This
is the single highest-risk pre-auth surface in the product and it is well built.

**The token and CSRF services are well reasoned.** HMAC-keyed refresh storage,
algorithm pinning, `iss`/`aud` checks, constant-time comparisons, one token family
per login, and — the best decision in the auth design — access tokens that carry
identity but never authority. See H6 for the one race to fix.

**Dependencies are clean.** Small, current, nothing unmaintained. Holding TypeScript
at 5.9.3 rather than 7 is a documented, correct decision (NestJS 11 needs
`emitDecoratorMetadata`) with no security cost. `pnpm-workspace.yaml` uses an
`allowBuilds` allowlist and `minimumReleaseAgeExclude` — good supply-chain hygiene
that most repos skip.

**Local-only infrastructure choices that are fine as-is:** trivial Postgres
credentials (`kudora:kudora`), Mailpit accepting any SMTP auth, and OpenLDAP with TLS
off are all correct for a laptop. What must change before deployment is listed in H4
and H5 — the problem is exposure on `0.0.0.0`, not the credentials themselves.

---

# Tooling added by this review

`scripts/check-secrets.mjs` — dependency-free, CI-safe. Run with
`node scripts/check-secrets.mjs`. It checks that `.env` is genuinely ignored and
`.env.example` genuinely is not (asserting the *outcome* via `git check-ignore`
rather than re-reading the patterns), that no real value from `.env` appears in any
committable file, that no private key or provider token is committable, and that no
committable file builds a cleartext `ldap://` URL alongside a bind password. It
currently exits non-zero on exactly one finding — C1. Suggested wiring (not applied,
as `package.json` is owned by another agent):

```json
"check:secrets": "node scripts/check-secrets.mjs",
"verify": "pnpm check:migrations && pnpm check:secrets && pnpm typecheck && pnpm test"
```

---

# Top 3 to fix before this handles real Kudos

1. **C1 — stop sending the AD password in cleartext, and rotate it.** This is the only
   finding whose blast radius is outside Kudora: it exposes a real domain account on
   the corporate network. One-line change, plus a rotation.
2. **C2 — make the ledger genuinely append-only.** `ENABLE ALWAYS` on both triggers, a
   `BEFORE TRUNCATE` statement trigger, and a non-superuser runtime role. Every
   financial guarantee in ADR-0001 currently rests on an honour system.
3. **H1 + H3 — the two ways an ordinary employee profits.** Throttle credential checks
   *before* they reach AD with a fail-closed limiter (H1 also being the one finding
   that can take the whole company offline), and make the pair-cap update an atomic
   `INSERT … ON CONFLICT … RETURNING` so concurrency cannot defeat the anti-trading
   rule (H3).

H2 (`Math.random` voucher codes) and H6 (the refresh-rotation race) are both one-line
fixes and should ride along with any of the above — H6 in particular, because it
silently disables the replay detection the rest of the token design is built around.
