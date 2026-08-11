/**
 * Nightly sweep of spent rate-limit windows.
 *
 * Redis expired these rows for free; a table does not, so the housekeeping has to
 * be somebody's job — and running it *as* a job rather than a timer means it is
 * visible in the Job table, retried on failure, and logged like everything else.
 *
 * The schedule is hardcoded rather than configurable: nothing about the product
 * changes if it runs at a different hour, and every knob an administrator can see
 * is one they have to understand.
 */
import { Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';

import { AppConfigService } from '../config/config.service.js';
import { JobsScheduler } from '../jobs/jobs.scheduler.js';
import { JobsWorker } from '../jobs/jobs.worker.js';
import { RateLimitService } from './rate-limit.service.js';
import type { Prisma } from '../generated/prisma/client.js';

export const JOB_RATE_LIMIT_PRUNE = 'rate-limit-prune';

const CRON = '30 4 * * *';
const LEASE_SECONDS = 5 * 60;

@Injectable()
export class RateLimitPruneJob implements OnModuleInit {
  constructor(
    private readonly config: AppConfigService,
    private readonly worker: JobsWorker,
    private readonly scheduler: JobsScheduler,
    private readonly rateLimit: RateLimitService,
  ) {}

  onModuleInit(): void {
    this.worker.register(JOB_RATE_LIMIT_PRUNE, () => this.run(), LEASE_SECONDS);
    this.scheduler.register({
      name: JOB_RATE_LIMIT_PRUNE,
      cron: CRON,
      timezone: this.config.company.timezone,
    });
  }

  private async run(): Promise<Prisma.InputJsonValue> {
    const deleted = await this.rateLimit.pruneExpired();
    return { deleted };
  }
}
