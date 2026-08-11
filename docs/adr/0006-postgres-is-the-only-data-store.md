# ADR-0006: Postgres is the only data store

Status: **accepted** (2026-08-11)

Supersedes the Redis dependency introduced with the original queue design.

## Context

Kudora ran Redis alongside Postgres. Measured against what it was actually
doing, the whole of it was:

| Use | Size |
|---|---|
| BullMQ | one queue, one job type (the nightly directory sync), one manual trigger |
| Principal cache | a 20-second read-through cache of one indexed primary-key lookup |
| Login throttle | one `INCR` + `EXPIRE` per credential check |
| Health probe | a `PING` reporting on Redis itself |

That is one scheduled job and two counters. Against it stood the running cost
of a second data store: a container to operate, a password to rotate, a
persistence mode to reason about (`appendonly yes`, `noeviction`, `512mb`), a
second thing to back up, a second thing that can be down, and a second thing an
attacker can reach — an open Redis on a routable network is remote code
execution with extra steps.

The deciding argument was not operational, though. It was correctness. The one
job Kudora runs writes to Postgres, and its bookkeeping lived in Redis. "The
sync succeeded" was recorded in one system and the rows it wrote in another,
with no transaction spanning them and nobody to referee a crash between the
two.

## Decision

**Postgres holds everything.** Redis, BullMQ and ioredis are removed.

1. **The queue is a table.** `Job` rows are claimed with
   `SELECT ... FOR UPDATE SKIP LOCKED`, the standard Postgres queue: concurrent
   claimers step over locked rows instead of blocking, so N replicas hand out N
   distinct jobs with no coordinator, and a claimer that is SIGKILLed loses its
   lock with its transaction. Retry backoff is expressed as a future `runAt`,
   so scheduling and retrying are the same mechanism and the same index.

2. **Cron is rows, not a resident timer.** Each maintenance beat computes the
   next occurrence in `COMPANY_TIMEZONE` and inserts a job keyed
   `<name>@<occurrence>`. The unique index on `dedupeKey` collapses every
   racing replica onto one row — no leader election, and a restart cannot stack
   a second nightly sync beside the first. A missed window is caught up rather
   than skipped, and only once however long the outage.

3. **A lease replaces the broker's liveness tracking.** A `RUNNING` row whose
   `leaseUntil` has passed is returned to `PENDING`; without it, a `kill -9`
   mid-sync strands a job nothing will ever claim again.

4. **The login throttle is a fixed-window counter table**, quantised so the
   window is part of the primary key and an increment is a single upsert. Redis
   got atomicity from being single-threaded; here it comes from the unique
   index. It still fails **open**: a broken counter must not lock the company
   out, and AD's own lockout policy is the control that actually protects the
   account.

5. **The principal cache becomes process-local**, with the same short TTL.

## Consequences

**Accepted costs.**

- *Polling.* The worker does one indexed lookup every `JOBS_POLL_INTERVAL_MS`
  (5s) instead of blocking on a Redis pop. An HTTP-triggered sync pokes the
  worker directly so an administrator never waits out an interval.
- *Cross-replica invalidation.* `PrincipalService.invalidate()` is now instant
  on the replica that performed the change and bounded by the 20-second TTL
  elsewhere. Deliberate, and the reason the TTL is short: it is a revocation
  bound now, not merely a freshness hint. If replica count ever makes those
  seconds matter, the fix is `LISTEN`/`NOTIFY` on a `principal-invalidated`
  channel — one dedicated connection — not a second data store.
- *Expiry is not free.* Redis dropped spent keys itself; `RateLimitCounter`
  rows are swept by a nightly job.

**What is gained.** One store to run, secure, monitor and back up. A database
backup is now a complete backup. Job history is queryable with SQL rather than
through a broker's own tooling. And the thing that started it: a job and the
rows it writes can commit together.

## When this would be the wrong decision

Postgres-as-queue is not universal advice. It stops being right somewhere
around sustained thousands of jobs per second, or when jobs are numerous and
short enough that polling latency dominates useful work, or when queue traffic
would compete with user queries for the same connection pool. Kudora runs one
job a night for a company of 72 people. If that ever changes by three orders of
magnitude, revisit this — and note that the `Job` table is a much easier thing
to migrate away from than the BullMQ semantics it replaced.
