# Kudora

Peer recognition for teams. Employees thank each other with **Kudos** (`ᵏ`), and Kudos
become real rewards.

Every employee gets a monthly **giving allowance** that expires if unspent — it exists
to be given away. Kudos you *receive* land in a separate **earned balance** that never
expires and is what you spend in the rewards store. Every recognition carries a message
and at least one tag: no message, no send.

---

## Setup

Requires **Node 24** (`nvm use`), **pnpm 11** (`corepack enable pnpm`) and Docker.

```bash
cp .env.example .env      # 1. configure (see "Directory" below)
pnpm install              # 2. install workspace
pnpm infra:up             # 3. postgres 18 + redis + mailpit, health-gated
pnpm db:deploy            # 4. apply migrations
pnpm db:seed              # 5. seed ~500 recognitions across 7 periods
```

Or all five at once: `pnpm setup`.

| Service | URL |
|---|---|
| Postgres | `localhost:55433` |
| Redis | `localhost:56379` |
| Mailpit (email sink) | http://localhost:58025 |
| phpLDAPadmin (`--profile ldap`) | http://localhost:58081 |

Ports are non-default deliberately, so Kudora never collides with another local stack.
All are overridable in `.env`.

---

## Directory

Kudora authenticates against **Active Directory** and never writes to it — a read-only
bind account is sufficient.

AD differs from generic LDAP in ways the code must respect:

- the login attribute is `sAMAccountName`; there is no `uid`
- the stable identifier is `objectGUID` — the DN changes when a user moves OU, and
  `sAMAccountName` changes on rename, so neither is safe as a key
- disabled accounts are a **bit flag** on `userAccountControl`, not absent entries
- results are capped at 1000 per request, so the sync **must** page
- the DC returns referrals to other partitions that must not be chased

`ldaps://` requires the internal CA bundle in [`infra/ldap/ca/`](infra/ldap/ca/) —
the DC serves only its leaf certificate. Never disable certificate verification;
point `LDAP_CA_BUNDLE` at the bundle instead. Connect by hostname, not IP: the
certificate is a wildcard and IP connections fail hostname verification.

### Working offline

```bash
pnpm infra:ldap    # OpenLDAP seeded with a real-shaped roster
```

The bootstrap LDIF is generated from the live directory by
[`infra/ldap/export-from-ad.mjs`](infra/ldap/export-from-ad.mjs), which filters out
service accounts, guests and Exchange system mailboxes, and folds inconsistent
department spellings into canonical ones. Run `pnpm ldap:export:dry` to preview.

It mirrors production *shape* — real departments, reporting lines and name lengths —
but it is OpenLDAP, so it does **not** reproduce AD's quirks. Auth and sync changes
must still be verified against real AD before merge.

---

## Layout

```
apps/api        NestJS + Prisma 7 + Postgres 18
apps/web        React 19 + Vite + Tailwind 4
packages/shared types, Zod schemas, constants, design tokens
infra/          docker init scripts, LDAP bootstrap + CA
docs/adr/       architecture decision records
DESIGN.md       approved design plan — tokens, motion, layouts
```

## Money integrity

`LedgerEntry` is the source of truth for every coin movement; wallet balances are
derived caches reconciled nightly. The ledger is **append-only, enforced by a database
trigger** rather than by convention — `REVOKE` alone would not work, because the app
connects as the table owner and owners bypass their own grants.

All amounts are whole Kudos stored as `Int`; multipliers are integer basis points
(`12500` = ×1.25). No floats anywhere.

## Common commands

```bash
pnpm db:studio        # browse data
pnpm db:migrate       # create a migration from schema changes
pnpm infra:logs       # tail container logs
pnpm lint             # eslint, zero warnings tolerated
pnpm typecheck        # strict, no `any`
```

Re-seeding requires a reset (`pnpm db:reset`) — the append-only trigger deliberately
prevents deleting ledger rows.

---

## Two rules worth knowing

### Kudos cannot be traded

Kudos are not a transferable currency. The giving allowance can only be given away,
the earned balance can only be spent on rewards, and nothing ever moves earned back
into giving — so nobody can re-gift what they were given.

That alone is not enough. The monthly allowance is free and expires unspent, so a
reciprocal pair ("give me 100 and I'll give you 100") costs both people nothing and
hands both of them real rewards. Rather than police that after the fact, Kudora
removes the payoff: **only the first 150ᵏ received from any one colleague per season
becomes spendable.** Beyond that the recognition still posts, still appears on the
feed and still counts as appreciation — it just buys nothing.

A genuine relationship is unaffected; being thanked often by the same person is
normal. What disappears is the arbitrage. Reciprocity detection still exists, but
only as an advisory signal in the moderation queue — never as the primary defence.

The cap is `antiTrading.pairSpendableCapPerSeason` in Settings, admin-editable; 0
disables it. `RECEIVE` is always posted at face value and `PAIR_CAP_FORFEIT` claws
back the excess, so the ledger still reconciles exactly and every forfeit is
auditable.

### Buying coffee at the company café

Café items are a distinct `CAFE` category with `INSTANT_VOUCHER` fulfilment:

1. Employee taps **Buy** — coins are held immediately and a voucher is issued.
2. The app shows a QR plus a short typed fallback code (`HX*6-TNVS`).
3. Café staff scan or type it; the voucher is burned.
4. The hold becomes a spend and the redemption is `FULFILLED`.
5. If it expires unburned, a sweep job releases the hold and the coins return.

Coins are held at issue, not at burn — otherwise one balance could back ten
vouchers. Vouchers are short-lived (15 min default) so a code cannot become an
informal tradeable token. There is no approval step: a coffee that needs sign-off is
not a coffee. Per-item daily limits (`dailyLimitPerUser`) stop the café becoming a
Kudos laundry.

The `CAFE_OPERATOR` role can burn vouchers and do nothing else — it runs on a shared
counter device, so it is the least privileged role in the system. Every burn records
which operator did it, so counter disputes are resolvable.

**All rewards, café included, are fully admin-editable** — cost, stock, daily limit,
approval requirement, visibility, images and both locales. Nothing in the app branches
on a reward slug or name; behaviour comes from `category` and `fulfillmentType`.
