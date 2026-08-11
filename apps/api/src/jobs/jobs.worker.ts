/**
 * The polling worker.
 *
 * Handlers register themselves by name; the worker claims only registered names,
 * runs them one at a time, and settles the row. Polling — rather than Redis's
 * blocking pop — is the one real concession of the move to Postgres, and it costs
 * a single indexed lookup every JOBS_POLL_INTERVAL that finds nothing. At this
 * size that is noise; what it buys is one fewer piece of infrastructure to run,
 * secure and back up.
 *
 * Concurrency is deliberately 1 per process. Kudora's only background job is the
 * directory sync, which already serialises itself behind an advisory lock, and a
 * queue that runs everything sequentially has no interleaving to reason about.
 */
import { Injectable, Logger } from '@nestjs/common';
import type { OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { hostname } from 'node:os';

import { AppConfigService } from '../config/config.service.js';
import { JobsService } from './jobs.service.js';
import type { Prisma } from '../generated/prisma/client.js';

export type JobHandler = (data: Prisma.JsonValue) => Promise<Prisma.InputJsonValue>;

interface Registration {
  readonly handler: JobHandler;
  /**
   * How long this job may run before another process is allowed to assume the
   * one holding it has died. Must exceed the job's realistic worst case: too
   * short and a slow run gets a second, concurrent copy.
   */
  readonly leaseSeconds: number;
}

/** Maintenance (lease recovery, retention, schedule top-up) runs on this beat. */
const MAINTENANCE_INTERVAL_MS = 60_000;

@Injectable()
export class JobsWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(JobsWorker.name);
  private readonly registry = new Map<string, Registration>();
  private readonly workerId = `${hostname()}:${process.pid}`;

  private running = false;
  private stopping = false;
  private loop: Promise<void> | null = null;
  private wakeUp: (() => void) | null = null;
  private lastMaintenanceAt = 0;
  /** Called on each maintenance beat; JobsScheduler installs itself here. */
  private onMaintenance: (() => Promise<void>) | null = null;

  constructor(
    private readonly config: AppConfigService,
    private readonly jobs: JobsService,
  ) {}

  /**
   * Registered during onModuleInit by the module that owns the work, so every
   * handler is in place before onApplicationBootstrap starts the loop. A job whose
   * handler is missing is simply never claimed — it waits, rather than failing.
   */
  register(name: string, handler: JobHandler, leaseSeconds: number): void {
    if (this.registry.has(name)) {
      throw new Error(`Job handler "${name}" is already registered`);
    }
    this.registry.set(name, { handler, leaseSeconds });
  }

  setMaintenanceHook(hook: () => Promise<void>): void {
    this.onMaintenance = hook;
  }

  /** Lets an HTTP request that just enqueued work skip the poll delay. */
  notify(): void {
    this.wakeUp?.();
  }

  onApplicationBootstrap(): void {
    if (!this.config.jobs.enabled) {
      this.logger.log('Job worker disabled (JOBS_ENABLED=false); this process serves HTTP only');
      return;
    }
    this.running = true;
    this.loop = this.run();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    this.wakeUp?.();
    // Await the in-flight job rather than severing it: a half-finished sync whose
    // lease has to expire before anyone retries it is a worse shutdown than
    // waiting a few seconds for it to land.
    if (this.loop !== null) await this.loop;
    this.running = false;
  }

  private async run(): Promise<void> {
    this.logger.log(
      { workerId: this.workerId, handlers: [...this.registry.keys()] },
      'Job worker started',
    );
    while (!this.stopping) {
      let worked = false;
      try {
        await this.maintain();
        worked = await this.tick();
      } catch (error) {
        // A failure here is the queue itself misbehaving (the database is down,
        // typically). Log and keep the loop alive; the next poll retries.
        this.logger.error({ err: error }, 'Job worker poll failed');
      }
      // Only sleep when the queue was empty: a burst drains at full speed instead
      // of one job per interval.
      if (!worked) await this.sleep(this.config.jobs.pollIntervalMs);
    }
    this.logger.log('Job worker stopped');
  }

  private async tick(): Promise<boolean> {
    const names = [...this.registry.keys()];
    const job = await this.jobs.claim(names, this.leaseFor(names), this.workerId);
    if (job === null) return false;

    const registration = this.registry.get(job.name);
    if (registration === undefined) {
      // Only reachable if a handler is unregistered mid-flight, which nothing does.
      await this.jobs.fail(job, new Error(`No handler registered for job "${job.name}"`));
      return true;
    }

    this.logger.log({ jobId: job.id, name: job.name, attempt: job.attempts }, 'Job started');
    try {
      const result = await registration.handler(job.data);
      await this.jobs.succeed(job.id, result);
      this.logger.log({ jobId: job.id, name: job.name }, 'Job succeeded');
    } catch (error) {
      await this.jobs.fail(job, error);
    }
    return true;
  }

  /**
   * The claim happens before we know which job we got, so the lease has to cover
   * the most patient handler registered. Overstating it only delays recovery from
   * a dead process; understating it would let a second copy of a slow job start.
   */
  private leaseFor(names: readonly string[]): number {
    let longest = 60;
    for (const name of names) {
      const registration = this.registry.get(name);
      if (registration !== undefined && registration.leaseSeconds > longest) {
        longest = registration.leaseSeconds;
      }
    }
    return longest;
  }

  private async maintain(): Promise<void> {
    const now = Date.now();
    if (now - this.lastMaintenanceAt < MAINTENANCE_INTERVAL_MS) return;
    this.lastMaintenanceAt = now;

    await this.jobs.reapExpiredLeases();
    await this.jobs.prune();
    if (this.onMaintenance !== null) await this.onMaintenance();
  }

  /** Interruptible sleep, so shutdown and `notify()` do not wait out the poll. */
  private sleep(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const timer = setTimeout(finish, ms);
      // Unreferenced: a sleeping worker must never be the reason the process
      // refuses to exit.
      timer.unref();
      this.wakeUp = finish;

      function finish(): void {
        clearTimeout(timer);
        resolve();
      }
    }).finally(() => {
      this.wakeUp = null;
    });
  }

  get isRunning(): boolean {
    return this.running;
  }
}
