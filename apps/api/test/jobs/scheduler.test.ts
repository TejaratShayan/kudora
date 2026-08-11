import { describe, expect, it } from 'vitest';

import { JobsScheduler } from '../../src/jobs/jobs.scheduler.js';
import { JobsService } from '../../src/jobs/jobs.service.js';
import { prisma } from '../setup/db.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * Cron without a broker (ADR-0006).
 *
 * Two things have to hold, and both were real bugs in the BullMQ version's
 * history: the pattern must be read in COMPANY_TIMEZONE rather than UTC, and
 * re-registering on boot must update the schedule rather than stack a second copy
 * beside it. Here the second property comes from a unique index, so it is worth
 * proving against the database that enforces it.
 */

const scheduler = (): JobsScheduler =>
  new JobsScheduler(new JobsService({ db: prisma } as unknown as PrismaService));

const NIGHTLY = { name: 'directory-sync', cron: '0 2 * * *', timezone: 'Asia/Tehran' } as const;

/** The hour a given instant falls on, as read in the company's zone. */
function hourIn(instant: Date, timeZone: string): number {
  const formatted = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    hour12: false,
  }).format(instant);
  return Number(formatted);
}

describe('scheduled jobs', () => {
  it('SCHEDULES THE NEXT RUN AT THE COMPANY-LOCAL HOUR', async () => {
    const jobs = scheduler();
    jobs.register(NIGHTLY);

    await jobs.ensureScheduled();

    const row = await prisma.job.findFirstOrThrow({ where: { name: 'directory-sync' } });
    // `0 2 * * *` means 02:00 in Tehran. Evaluated in UTC it would land at 05:30
    // local — neither quiet nor what the administrator configured.
    expect(hourIn(row.runAt, 'Asia/Tehran')).toBe(2);
    expect(row.runAt.getTime()).toBeGreaterThan(Date.now());
    expect(row.status).toBe('PENDING');
  });

  it('IS IDEMPOTENT ACROSS RESTARTS AND REPLICAS', async () => {
    const first = scheduler();
    first.register(NIGHTLY);
    await first.ensureScheduled();

    // A restart, then two other replicas booting at the same moment.
    const second = scheduler();
    second.register(NIGHTLY);
    const third = scheduler();
    third.register(NIGHTLY);
    await Promise.all([first.ensureScheduled(), second.ensureScheduled(), third.ensureScheduled()]);

    // One occurrence, one row — no leader election involved, just the unique index.
    expect(await prisma.job.count({ where: { name: 'directory-sync' } })).toBe(1);
  });

  it('KEEPS SCHEDULING THE OTHERS WHEN ONE PATTERN IS BROKEN', async () => {
    const jobs = scheduler();
    jobs.register({ name: 'broken', cron: 'not a cron', timezone: 'Asia/Tehran' });
    jobs.register(NIGHTLY);

    await jobs.ensureScheduled();

    expect(await prisma.job.count({ where: { name: 'broken' } })).toBe(0);
    expect(await prisma.job.count({ where: { name: 'directory-sync' } })).toBe(1);
  });

  it('CATCHES UP A MISSED WINDOW EXACTLY ONCE', async () => {
    const jobs = scheduler();
    const service = new JobsService({ db: prisma } as unknown as PrismaService);

    // The API was down at 02:00 and is starting again now: the row for that
    // occurrence still exists with its runAt in the past.
    await service.enqueue({
      name: 'directory-sync',
      runAt: new Date(Date.now() - 60 * 60 * 1000),
      dedupeKey: 'directory-sync@missed',
    });
    jobs.register(NIGHTLY);
    await jobs.ensureScheduled();

    const due = await service.claim(['directory-sync'], 60, 'worker-a');
    expect(due).not.toBeNull();
    // The missed run happens late rather than being skipped — and only the one,
    // however long the outage lasted, because only the next occurrence is ever
    // scheduled ahead.
    expect(await service.claim(['directory-sync'], 60, 'worker-a')).toBeNull();
  });
});
