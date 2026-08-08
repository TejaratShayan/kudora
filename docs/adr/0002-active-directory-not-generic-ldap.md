# ADR-0002: Treat the directory as Active Directory, not generic LDAP

Status: **accepted** (2026-08-05)

## Context

The brief specified generic LDAP with `uid`, a flat `ou=people`, and `ldapjs`. The
actual directory is Active Directory (`tejaratshayan.com`). Measured against it:

- there is no `uid` attribute; the login attribute is `sAMAccountName`
- users are nested several OUs deep; there is no flat people container
- of 140 enabled "person" objects, only **72 are people** — the rest are 43 service
  accounts, 12 guests, 11 Exchange `HealthMailbox` objects and 2 disabled-OU entries
- the `department` attribute holds 17 distinct strings for 11 real departments,
  including the misspelling "Bussiness & Support" and the case variant
  "Infrastructure & Devops"
- only 8 of 72 employees have a `thumbnailPhoto`

## Decision

1. **Identity keys off `objectGUID`**, not the DN and not `sAMAccountName`. The DN
   changes when a user moves OU; `sAMAccountName` changes on rename. We additionally
   store both, but never use them as foreign keys.
2. **Disabled accounts are detected via the `userAccountControl` bit flag**
   (`:1.2.840.113556.1.4.803:=2`), not by absence.
3. **The sync pages** (AD caps results at 1000) and **does not chase referrals**.
4. **Departments are canonicalised** through a `Department` + `DepartmentAlias`
   table. Grouping on the raw string would split one team into two and corrupt the
   per-head-count leaderboard normalisation, which is exactly the metric small teams
   win on. Unmapped values go to an admin review queue rather than being guessed.
5. **Only real employees are synced.** Service accounts would otherwise receive
   wallets, monthly grants, and leaderboard positions.
6. **Generated initials avatars are the primary case**, not a fallback, since 89% of
   employees have no photo.

## Consequences

- Fields the brief assumed mandatory are nullable: `email` (1 of 72 lacks it),
  `title`, `department`, `manager`.
- The offline OpenLDAP container cannot reproduce AD's quirks — no
  `sAMAccountName`, no bit flags, no paging limit, no referrals. It is useful for
  UI work; auth and sync changes must be verified against real AD before merge.
- The bind account is temporary and must remain swappable via env alone.
