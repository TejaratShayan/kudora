/**
 * The job store: enqueue, claim, settle.
 *
 * This is the half of the queue that talks to Postgres. The polling loop that
 * calls it lives in JobsWorker, and the cron arithmetic in JobsScheduler.
 *
 * ── Why a table and not a broker ─────────────────────────────────────────────
 *
 * Kudora ran BullMQ on Redis until the whole platform moved to a single data
 * store. The replacement is not a compromise: for work that reads and writes the
 * same database it is finishing, a table is strictly better than a broker,
 * because the job and its effects share one transaction. With Redis, "sync
 * completed" was recorded in one system and the rows it wrote in another, and
 * a crash between the two left them disagreeing with nobody to referee.
 *
 * The claim is the standard `FOR UPDATE SKIP LOCKED` pattern: the SELECT takes a
 * row lock and any concurrent claimer steps over locked rows instead of blocking
 * on them. N replicas therefore hand out N distinct jobs with no coordinator, no
 * leader election, and no lost job if one of them is SIGKILLed mid-claim — the
 * lock dies with its transaction.
 */
import { Injectable, Logger } from '@nestjs/common';

import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface EnqueueInput {
  readonly name: string;
  readonly data?: Prisma.InputJsonValue;
  /** Due time. Defaults to now — a job with no schedule is simply already due. */
  readonly runAt?: Date;
  /** Idempotency key. A second enqueue with the same key returns the first row. */
  readonly dedupeKey?: string;
  readonly maxAttempts?: number;
}

export interface ClaimedJob {
  readonly id: string;
  readonly name: string;
  readonly data: Prisma.JsonValue;
  readonly attempts: number;
  readonly maxAttempts: number;
}

/** Matches BullMQ's old `{ type: 'exponential', delay: 60_000 }`, capped. */
const BACKOFF_BASE_SECONDS = 60;
const BACKOFF_CAP_SECONDS = 60 * 60;

/** Retention, also carried over from the BullMQ defaults it replaces. */
const KEEP_SUCCEEDED_DAYS = 7;
const KEEP_FAILED_DAYS = 30;

export function backoffSeconds(attempts: number): number {
  const raw = BACKOFF_BASE_SECONDS * 2 ** Math.max(0, attempts - 1);
  return Math.min(raw, BACKOFF_CAP_SECONDS);
}

@Injectable()
export class JobsService {
  private readonly logger = new Logger(JobsService.name);

  constructor(private readonly prisma: PrismaService) {}

  async enqueue(input: EnqueueInput): Promise<{ id: string; deduped: boolean }> {
    try {
      const row = await this.prisma.db.job.create({
        data: {
          name: input.name,
          data: input.data ?? {},
          ...(input.runAt === undefined ? {} : { runAt: input.runAt }),
          ...(input.dedupeKey === undefined ? {} : { dedupeKey: input.dedupeKey }),
          ...(input.maxAttempts === undefined ? {} : { maxAttempts: input.maxAttempts }),
        },
        select: { id: true },
      });
      return { id: row.id, deduped: false };
    } catch (error) {
      // The unique index on dedupeKey is the arbiter of "already scheduled", so a
      // conflict is the expected outcome of two replicas racing, not an error.
      if (
        input.dedupeKey !== undefined &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const existing = await this.prisma.db.job.findUnique({
          where: { dedupeKey: input.dedupeKey },
          select: { id: true },
        });
        if (existing !== null) return { id: existing.id, deduped: true };
      }
      throw error;
    }
  }

  /**
   * Takes the oldest due job the caller has a handler for, or null.
   *
   * `name IN (...)` rather than "any job": during a rolling deploy an older
   * replica must leave work it does not understand alone. Claiming it would burn
   * the attempts and dead-letter a job the new replica handles perfectly well.
   */
  async claim(names: readonly string[], leaseSeconds: number, workerId: string): Promise<ClaimedJob | null> {
    if (names.length === 0) return null;

    const rows = await this.prisma.db.$queryRaw<ClaimedJob[]>(Prisma.sql`
      UPDATE "Job" AS j
         SET status       = 'RUNNING',
             attempts     = j.attempts + 1,
             "startedAt"  = COALESCE(j."startedAt", now()),
             "leaseUntil" = now() + ${leaseSeconds}::int * interval '1 second',
             "lockedBy"   = ${workerId}
       WHERE j.id = (
               SELECT id
                 FROM "Job"
                WHERE status = 'PENDING'
                  AND "runAt" <= now()
                  AND name IN (${Prisma.join([...names])})
                ORDER BY "runAt", id
                  FOR UPDATE SKIP LOCKED
                LIMIT 1
             )
      RETURNING j.id, j.name, j.data, j.attempts, j."maxAttempts"
    `);
    return rows[0] ?? null;
  }

  async succeed(id: string, result: Prisma.InputJsonValue): Promise<void> {
    await this.prisma.db.job.update({
      where: { id },
      data: {
        status: 'SUCCEEDED',
        finishedAt: new Date(),
        leaseUntil: null,
        lockedBy: null,
        error: null,
        result,
      },
    });
  }

  /**
   * Records a failure and decides whether the job gets another go.
   *
   * The retry is expressed purely as a future `runAt`: there is no separate
   * "delayed" state to get out of step with the queue, and the same index serves
   * scheduling and backoff.
   */
  async fail(job: ClaimedJob, error: unknown): Promise<{ retrying: boolean }> {
    const message = error instanceof Error ? error.message : String(error);
    const exhausted = job.attempts >= job.maxAttempts;

    await this.prisma.db.job.update({
      where: { id: job.id },
      data: exhausted
        ? { status: 'FAILED', finishedAt: new Date(), leaseUntil: null, lockedBy: null, error: message }
        : {
            status: 'PENDING',
            runAt: new Date(Date.now() + backoffSeconds(job.attempts) * 1000),
            leaseUntil: null,
            lockedBy: null,
            error: message,
          },
    });

    if (exhausted) {
      this.logger.error({ jobId: job.id, name: job.name, attempts: job.attempts, err: message }, 'Job failed permanently');
    } else {
      this.logger.warn(
        { jobId: job.id, name: job.name, attempts: job.attempts, retryInSeconds: backoffSeconds(job.attempts) },
        'Job failed; will retry',
      );
    }
    return { retrying: !exhausted };
  }

  /**
   * Returns jobs whose worker died to the pool.
   *
   * Without this a `kill -9` during the nightly sync leaves a row RUNNING for
   * ever: no process owns it, and nothing else will ever claim it because it is
   * no longer PENDING. The lease is the liveness signal, and it is deliberately
   * generous — a slow directory pull must not be declared dead while it works.
   */
  async reapExpiredLeases(): Promise<number> {
    const reaped = await this.prisma.db.$executeRaw(Prisma.sql`
      UPDATE "Job"
         SET status       = CASE WHEN attempts >= "maxAttempts" THEN 'FAILED'::"JobStatus"
                                 ELSE 'PENDING'::"JobStatus" END,
             "finishedAt" = CASE WHEN attempts >= "maxAttempts" THEN now() ELSE NULL END,
             "leaseUntil" = NULL,
             "lockedBy"   = NULL,
             error        = 'Lease expired: the process running this job stopped without reporting.'
       WHERE status = 'RUNNING'
         AND "leaseUntil" < now()
    `);
    if (reaped > 0) this.logger.warn({ reaped }, 'Recovered jobs from expired leases');
    return reaped;
  }

  /** Keeps enough history to answer "did last night's sync run?", and no more. */
  async prune(): Promise<number> {
    return this.prisma.db.$executeRaw(Prisma.sql`
      DELETE FROM "Job"
       WHERE ("status" = 'SUCCEEDED' AND "finishedAt" < now() - ${KEEP_SUCCEEDED_DAYS}::int * interval '1 day')
          OR ("status" = 'FAILED'    AND "finishedAt" < now() - ${KEEP_FAILED_DAYS}::int * interval '1 day')
    `);
  }
}
