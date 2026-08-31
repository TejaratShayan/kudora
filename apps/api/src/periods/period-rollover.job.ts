/**
 * Registers the monthly rollover with the job queue.
 *
 * `PERIOD_ROLLOVER_CRON` has been in the environment schema and the ConfigMap
 * from the beginning, documented as the monthly rollover, and nothing read it —
 * so the value was configuration for a job that did not exist. This is the
 * reader.
 *
 * The lease is generous because the run grants every active person in one pass
 * and each grant is its own transaction with a row lock. Declaring it dead
 * mid-run would start a second copy, which the advisory lock inside
 * PeriodRolloverService would refuse anyway — so the only outcome would be a
 * burnt retry.
 */
import { Injectable, Logger } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';

import { AppConfigService } from '../config/config.service.js';
import { JobsScheduler } from '../jobs/jobs.scheduler.js';
import { JobsWorker } from '../jobs/jobs.worker.js';
import { PeriodRolloverService } from './period-rollover.service.js';
import type { Prisma } from '../generated/prisma/client.js';

export const JOB_PERIOD_ROLLOVER = 'period-rollover';

const LEASE_SECONDS = 15 * 60;

@Injectable()
export class PeriodRolloverJob implements OnModuleInit {
  private readonly logger = new Logger(PeriodRolloverJob.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly worker: JobsWorker,
    private readonly scheduler: JobsScheduler,
    private readonly rollover: PeriodRolloverService,
  ) {}

  onModuleInit(): void {
    this.worker.register(JOB_PERIOD_ROLLOVER, (data) => this.run(data), LEASE_SECONDS);
    this.scheduler.register({
      name: JOB_PERIOD_ROLLOVER,
      cron: this.config.periodRolloverCron,
      timezone: this.config.company.timezone,
    });
  }

  private async run(data: Prisma.JsonValue): Promise<Prisma.InputJsonValue> {
    const record: Record<string, unknown> =
      typeof data === 'object' && data !== null && !Array.isArray(data) ? data : {};
    const actorId = typeof record.actorId === 'string' ? record.actorId : null;

    const summary = await this.rollover.run(actorId);
    // null means another process held the advisory lock. Not a failure.
    if (summary === null) return { skipped: true };

    this.logger.log(summary, 'Period rollover job finished');
    return { ...summary };
  }
}
