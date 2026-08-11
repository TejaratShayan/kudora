# Kudora — production checklist

What has to be true before real people use this, in the order it has to
happen. Items marked **(you)** cannot be done from inside the repo.

---

## 1. Secrets and accounts

- [ ] **(you) Rotate the AD password** that was ever present in a local
  `.env`. The bind account is temporary and referenced only through env —
  never in code — so rotation is config-only.
- [ ] **(you) Replace the bind account** with a dedicated read-only service
  account when the directory team provides one (`LDAP_BIND_DN` +
  `LDAP_BIND_PASSWORD`).
- [ ] Generate fresh `JWT_*` secrets for production. Anything that has been
  on a developer laptop is a development secret.
- [ ] Set `AUTH_COOKIE_SECURE=true` (or the config equivalent) — refresh
  cookies must be Secure + SameSite=Strict behind TLS.
- [ ] `DEV_AUTH_BYPASS` must be unset. The API refuses to boot with it under
  `NODE_ENV=production`, but belt and braces.

## 2. Data stores

Postgres is the only data store. There is no cache, broker or queue to
provision, secure or back up separately — the job queue and the login
throttle are tables, so a database backup is a complete backup.

- [ ] Set `APP_DB_PASSWORD` before first volume init so
  `infra/postgres/init/02-app-role.sh` creates the DML-only `kudora_app`
  role. Point the runtime `DATABASE_URL` at it; keep migrations on the
  owner URL. The ledger's append-only trigger plus real grants beats the
  trigger alone.
- [ ] `pnpm db:deploy` — 17 migrations, all hand-reviewed, none destructive
  (checked by `pnpm check:migrations` in CI).
- [ ] Decide `JOBS_ENABLED`. True everywhere is safe (claims are race-free
  via `FOR UPDATE SKIP LOCKED`); setting it false on all but one replica
  just keeps the nightly sync's logs in one place.

## 3. First boot order

This order matters once, on the first deployment:

1. Migrate (`pnpm db:deploy`). Do **not** run the dev seed in production.
2. Configure role mappings in **Admin → Access** (AD group DN → role), or
   accept that everyone arrives as EMPLOYEE.
3. **(you) Run the first directory sync manually** — from Admin → Access →
   "Sync directory now" — and watch it. If the database was ever seeded, the
   seeded users carry `seed-guid-*` object GUIDs and an unattended sync would
   create duplicates; production should start from an unseeded database.
4. Sign in as the person who should be SUPER_ADMIN… which requires a mapping
   from step 2 to have granted it. Chicken-and-egg escape hatch: a role
   override inserted by the DBA (`RoleOverride` row) for the first admin.
5. Set the money rules in **Admin → Settings** (allowance, caps) and build
   the catalogue before announcing anything — an empty store teaches people
   not to come back.
6. If suppliers will be paid for what they sell: set `payout.tomanPerKudo`
   and the minimum, add each supplier's Sheba in **Admin → Suppliers →
   Bank account**, link its counter staff, and only then switch
   `payout.enabled` on. In that order — a café must never be able to submit
   a request against a rate nobody chose.

## 4. Web

- [ ] Build with `VITE_API_MODE=http` and `VITE_API_BASE` pointing at the
  API. Anything else ships the mock.
- [ ] Serve `dist/` behind the same origin as `/api/v1` (the cookie contract
  assumes it), with SPA fallback to `index.html`.
- [ ] Fonts, QR, i18n are self-contained — no CDN calls at runtime.

## 5. Known-good state at handoff

- `pnpm verify` green: migrations · secrets scan · lint · typecheck ·
  the full suite (381 shared, 23 web, api integration)
- Both production builds compile (`web` 455ms bundle, `api` tsc clean)
- Forbidden words enforced server-side with the same matcher the browser runs
- Refresh rotation race-safe; voucher codes CSPRNG; login throttled
  per-username ahead of AD's own lockout

## 6. Deliberately not done (decisions, not oversights)

- **Dark mode** — the approved design is light-only.
- **Comments on recognitions** — `commentCount` is modelled; the feature was
  never built.
- **`BlockedWord` table** — legacy, unread, kept because dropping it is a
  destructive migration with no urgency.
- **E2E suite** — smoke coverage is DOM-less render tests; Playwright remains
  the right tool when interaction coverage is wanted.
- **Persian copy** — normalised to one polite register, but a native
  speaker's review is worth an hour before launch.
