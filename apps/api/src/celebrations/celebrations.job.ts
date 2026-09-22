/**
 * Registers the daily celebration run with the job queue.
 *
 * ── The grants were never paid ───────────────────────────────────────────────
 *
 * `CelebrationsService.runFor` — the method that decides who is celebrating today
 * and creates the coins for it — had no caller anywhere in `src`. The wall was
 * wired to the controller and worked, so the product announced every birthday and
 * every anniversary and paid nobody. The service's tests call `grantOnce` directly,
 * which is why nothing was failing. This is the reader.
 *
 * ── Why daily, and why early ─────────────────────────────────────────────────
 *
 * A birthday is a calendar date in company time, so the run has to happen at least
 * once inside each local day or the day is simply missed. 01:00 puts it after
 * midnight in COMPANY_TIMEZONE and before people are awake to see the wall, and an
 * hour clear of the 02:00 directory sync — which is what corrects the dates this
 * reads, and which should not be racing it.
 *
 * ── A missed day is not re-paid, and a double run is not either ──────────────
 *
 * `SystemGrant @@unique([userId, kind, periodKey])` is the guard, not this schedule.
 * A retry after a lease expiry, two replicas firing the same minute, and an
 * administrator re-running by hand all converge on exactly one payment.
 */
import { Injectable, Logger } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';

import { AppConfigService } from '../config/config.service.js';
import { CelebrationsService } from './celebrations.service.js';
import { JobsScheduler } from '../jobs/jobs.scheduler.js';
import { JobsWorker } from '../jobs/jobs.worker.js';
import type { Prisma } from '../generated/prisma/client.js';

export const JOB_CELEBRATIONS = 'celebrations';

const LEASE_SECONDS = 10 * 60;

@Injectable()
export class CelebrationsJob implements OnModuleInit {
  private readonly logger = new Logger(CelebrationsJob.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly worker: JobsWorker,
    private readonly scheduler: JobsScheduler,
    private readonly celebrations: CelebrationsService,
  ) {}

  onModuleInit(): void {
    this.worker.register(JOB_CELEBRATIONS, () => this.run(), LEASE_SECONDS);
    this.scheduler.register({
      name: JOB_CELEBRATIONS,
      cron: this.config.celebrationCron,
      timezone: this.config.company.timezone,
    });
  }

  private async run(): Promise<Prisma.InputJsonValue> {
    const summary = await this.celebrations.runFor(new Date());
    this.logger.log(summary, 'Celebration job finished');
    return { ...summary };
  }
}
