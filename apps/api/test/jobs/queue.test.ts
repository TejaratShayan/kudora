import { beforeEach, describe, expect, it } from 'vitest';

import { JobsService, backoffSeconds } from '../../src/jobs/jobs.service.js';
import { prisma } from '../setup/db.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * The job queue that replaced BullMQ (ADR-0006).
 *
 * Every property asserted here used to be somebody else's problem — the broker's.
 * Owning the queue means owning the proofs, and against the real database rather
 * than a stub, because the interesting half is the SQL: `FOR UPDATE SKIP LOCKED`,
 * an `ON CONFLICT` acting as arbiter, and a lease compared to `now()` on the
 * server. None of that can be exercised by mocking Prisma.
 */

const service = (): JobsService => new JobsService({ db: prisma } as unknown as PrismaService);

const NAMES = ['test-job'] as const;

describe('job queue', () => {
  let jobs: JobsService;

  beforeEach(() => {
    jobs = service();
  });

  it('CLAIMS A DUE JOB EXACTLY ONCE', async () => {
    await jobs.enqueue({ name: 'test-job', data: { n: 1 } });

    const first = await jobs.claim(NAMES, 60, 'worker-a');
    const second = await jobs.claim(NAMES, 60, 'worker-b');

    expect(first?.name).toBe('test-job');
    expect(first?.attempts).toBe(1);
    // The whole point of the claim: nobody else can have it.
    expect(second).toBeNull();
  });

  it('HANDS CONCURRENT CLAIMERS DIFFERENT ROWS', async () => {
    await jobs.enqueue({ name: 'test-job', data: { n: 1 } });
    await jobs.enqueue({ name: 'test-job', data: { n: 2 } });

    // Two replicas polling at the same instant. SKIP LOCKED must make them step
    // over each other's row rather than one blocking or both taking the same job.
    const [a, b] = await Promise.all([
      jobs.claim(NAMES, 60, 'worker-a'),
      jobs.claim(NAMES, 60, 'worker-b'),
    ]);

    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(a?.id).not.toBe(b?.id);
  });

  it('LEAVES A JOB SCHEDULED FOR THE FUTURE ALONE', async () => {
    await jobs.enqueue({ name: 'test-job', runAt: new Date(Date.now() + 60_000) });

    expect(await jobs.claim(NAMES, 60, 'worker-a')).toBeNull();
  });

  it('LEAVES WORK IT HAS NO HANDLER FOR ALONE', async () => {
    await jobs.enqueue({ name: 'job-from-a-newer-deploy' });

    // A rolling deploy puts old and new replicas side by side. The old one must
    // not claim work it cannot run and burn its attempts dead-lettering it.
    expect(await jobs.claim(NAMES, 60, 'worker-a')).toBeNull();

    const row = await prisma.job.findFirst({ where: { name: 'job-from-a-newer-deploy' } });
    expect(row?.status).toBe('PENDING');
    expect(row?.attempts).toBe(0);
  });

  it('DEDUPLICATES ON dedupeKey INSTEAD OF DOUBLE-SCHEDULING', async () => {
    const first = await jobs.enqueue({ name: 'test-job', dedupeKey: 'nightly@2026-08-12T02:00' });
    const second = await jobs.enqueue({ name: 'test-job', dedupeKey: 'nightly@2026-08-12T02:00' });

    expect(second.deduped).toBe(true);
    expect(second.id).toBe(first.id);
    expect(await prisma.job.count({ where: { name: 'test-job' } })).toBe(1);
  });

  it('RETRIES WITH BACKOFF, THEN GIVES UP AT maxAttempts', async () => {
    await jobs.enqueue({ name: 'test-job', maxAttempts: 2 });

    const first = await jobs.claim(NAMES, 60, 'worker-a');
    const firstOutcome = await jobs.fail(first!, new Error('AD unreachable'));
    expect(firstOutcome.retrying).toBe(true);

    const afterFirst = await prisma.job.findUniqueOrThrow({ where: { id: first!.id } });
    expect(afterFirst.status).toBe('PENDING');
    expect(afterFirst.error).toBe('AD unreachable');
    // Backoff is expressed purely as a future runAt — there is no separate
    // "delayed" state that could disagree with the queue.
    expect(afterFirst.runAt.getTime()).toBeGreaterThan(Date.now() + 30_000);

    // Make it due again, then exhaust it.
    await prisma.job.update({ where: { id: first!.id }, data: { runAt: new Date() } });
    const second = await jobs.claim(NAMES, 60, 'worker-a');
    expect(second?.attempts).toBe(2);
    const secondOutcome = await jobs.fail(second!, new Error('AD unreachable'));
    expect(secondOutcome.retrying).toBe(false);

    const dead = await prisma.job.findUniqueOrThrow({ where: { id: first!.id } });
    expect(dead.status).toBe('FAILED');
    expect(dead.finishedAt).not.toBeNull();
  });

  it('BACKOFF GROWS EXPONENTIALLY AND THEN STOPS GROWING', () => {
    expect(backoffSeconds(1)).toBe(60);
    expect(backoffSeconds(2)).toBe(120);
    expect(backoffSeconds(3)).toBe(240);
    // Without the cap, attempt 20 would schedule a retry 30 years out.
    expect(backoffSeconds(20)).toBe(3600);
  });

  it('RECOVERS A JOB WHOSE WORKER DIED', async () => {
    await jobs.enqueue({ name: 'test-job', maxAttempts: 3 });
    const claimed = await jobs.claim(NAMES, 60, 'worker-that-dies');

    // Simulate `kill -9` mid-job: the row stays RUNNING and its lease lapses.
    await prisma.job.update({
      where: { id: claimed!.id },
      data: { leaseUntil: new Date(Date.now() - 1_000) },
    });

    expect(await jobs.reapExpiredLeases()).toBe(1);

    const recovered = await prisma.job.findUniqueOrThrow({ where: { id: claimed!.id } });
    expect(recovered.status).toBe('PENDING');
    expect(recovered.lockedBy).toBeNull();
    // Without recovery this row would be claimable by nobody, for ever.
    expect(await jobs.claim(NAMES, 60, 'worker-b')).not.toBeNull();
  });

  it('DOES NOT RESURRECT A DEAD JOB FOR EVER', async () => {
    await jobs.enqueue({ name: 'test-job', maxAttempts: 1 });
    const claimed = await jobs.claim(NAMES, 60, 'worker-that-dies');
    await prisma.job.update({
      where: { id: claimed!.id },
      data: { leaseUntil: new Date(Date.now() - 1_000) },
    });

    await jobs.reapExpiredLeases();

    // Attempts were already spent, so recovery must dead-letter it rather than
    // hand it to another process to be killed by the same poison payload.
    const row = await prisma.job.findUniqueOrThrow({ where: { id: claimed!.id } });
    expect(row.status).toBe('FAILED');
  });

  it('DOES NOT REAP A LEASE THAT IS STILL VALID', async () => {
    await jobs.enqueue({ name: 'test-job' });
    await jobs.claim(NAMES, 3_600, 'worker-a');

    // A slow directory pull is still alive; declaring it dead would start a
    // second, concurrent copy of it.
    expect(await jobs.reapExpiredLeases()).toBe(0);
  });

  it('PRUNES OLD HISTORY AND KEEPS RECENT HISTORY', async () => {
    const old = await jobs.enqueue({ name: 'test-job', dedupeKey: 'old' });
    const recent = await jobs.enqueue({ name: 'test-job', dedupeKey: 'recent' });
    const oldFailure = await jobs.enqueue({ name: 'test-job', dedupeKey: 'old-failure' });

    const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000);
    await prisma.job.update({
      where: { id: old.id },
      data: { status: 'SUCCEEDED', finishedAt: daysAgo(8) },
    });
    await prisma.job.update({
      where: { id: recent.id },
      data: { status: 'SUCCEEDED', finishedAt: daysAgo(1) },
    });
    // Failures are kept four times longer: they are the ones somebody may still
    // need to explain.
    await prisma.job.update({
      where: { id: oldFailure.id },
      data: { status: 'FAILED', finishedAt: daysAgo(8) },
    });

    expect(await jobs.prune()).toBe(1);
    expect(await prisma.job.findUnique({ where: { id: old.id } })).toBeNull();
    expect(await prisma.job.findUnique({ where: { id: recent.id } })).not.toBeNull();
    expect(await prisma.job.findUnique({ where: { id: oldFailure.id } })).not.toBeNull();
  });

  it('RECORDS THE RESULT OF A SUCCESSFUL RUN', async () => {
    await jobs.enqueue({ name: 'test-job' });
    const claimed = await jobs.claim(NAMES, 60, 'worker-a');

    await jobs.succeed(claimed!.id, { created: 3, updated: 11 });

    const row = await prisma.job.findUniqueOrThrow({ where: { id: claimed!.id } });
    expect(row.status).toBe('SUCCEEDED');
    expect(row.result).toEqual({ created: 3, updated: 11 });
    expect(row.leaseUntil).toBeNull();
  });
});
