# ADR-0004: Settings are a typed registry, and allowance resolves person-first

Status: **accepted** (2026-08-08)

## Context

`Setting` is a `Json` column keyed by an arbitrary string, read on nearly every coin
movement. Feature 3 puts an admin form in front of it. Two decisions had to be made
before that form could exist, and both are about money.

### 1. What may be written

The obvious design — `PUT /admin/settings/:key` over the table — is a remote code
path into every business rule in the product. It accepts
`recognition.maxAmount = "banana"`, `allowance.monthlyAmount = -1`, and a brand-new
key `recogniton.maxAmount` (note the typo) that reads back as the default forever
while the admin looks at a form that says "saved". Every one of those fails silently:
nothing throws, the row is written, and the rule quietly does something else.

There are also keys in the table that must never be web-editable at all —
`auth.loginMaxAttemptsPerWindow` is read by the login throttle, and raising it through
a settings screen is a security decision wearing a product decision's clothes.

### 2. Which tier decides an allowance

The brief states the order as **user → role → department → global**. The
implementation shipped in milestone 1 had no user tier at all, and scored
*department* as more specific than *role* (department = 2, role = 1). So the two
disagreed, and nobody would notice until two rules matched one person.

Separately, Prisma's `@@unique([departmentId, role])` on `AllowanceRule` does not do
what its comment claims: Postgres treats NULLs as **distinct** in a unique index, so
two rules of `(NULL, 'TEAM_LEAD')` coexist happily — and the resolver would then pick
whichever the scan returned first. A company-wide allowance deciding itself on row
order.

## Decision

1. **A typed registry (`settings-registry.ts`) is the allow-list, the validator and
   the source of the UI's labels.** A key absent from it cannot be written through the
   API. Each entry carries a Zod schema, a fallback, bilingual label and help text,
   and an `affectsMoney` flag.

2. **Cross-key rules are validated against the merged state**, not the patch. An
   admin who lowers the maximum today and raises the minimum tomorrow makes two
   individually harmless requests that together leave every send failing. Validation
   sees `current + patch`, which is the state that would actually exist.

3. **A settings write is all-or-nothing**, and only genuinely changed keys are
   written. Every no-op write is an audit row someone must read past during an
   incident.

4. **Allowance resolves user → (role + department) → role → department → default**,
   following the brief. The new `UserAllowanceOverride` is the user tier: one row per
   person, mandatory reason, `0` allowed and meaningful.

5. **Two partial unique indexes** close the NULL hole:
   `(role) WHERE departmentId IS NULL` and `(departmentId) WHERE role IS NULL`. They
   are raw SQL Prisma cannot express, so they are listed in
   `scripts/check-migrations.mjs` alongside the GIN indexes and the append-only
   triggers.

6. **Nothing on this surface is retroactive.** Changing the allowance does not
   re-grant the open period; changing the pair cap does not re-score past
   recognitions; changing a label's multiplier does not re-price recognitions already
   sent, because `RecognitionTag` stores the weight in force at the time.

## Consequences

- Adding a setting means adding a registry entry. That is the point: the entry is
  what makes it editable, validated, labelled in both languages, and visible on the
  admin screen — all at once, in one place.
- The web form renders the registry rather than a hand-written list of fields, so a
  new key appears on screen the day it is registered. A hand-written form would be a
  second declaration of which settings exist.
- **Behaviour change**: role now beats department. Any deployment that had relied on
  the old scoring would see different amounts. There is no such deployment yet, and
  the order is pinned by a test named after the brief.
- `UserAllowanceOverride` deliberately has no history table. The audit log already
  records every change with before and after; a second history is a second thing to
  keep correct.
- **A per-user override of `0` is legal.** It is how giving is paused without
  deactivating an account, and the falsy-zero bug it invites is pinned by its own
  test.
