/**
 * Cron, expressed as rows.
 *
 * There is no resident timer holding the schedule in memory. Each maintenance
 * beat asks "what is the next occurrence of this pattern?" and writes a job row
 * due at that instant, keyed `<name>@<occurrence>`. The unique index on
 * `dedupeKey` collapses every racing replica onto one row, which is why this
 * needs no leader election and why restarting the API cannot stack a second copy
 * of the nightly sync beside the first — the failure that made BullMQ's
 * repeatable jobs need a stable jobId.
 *
 * Occurrences are computed in COMPANY_TIMEZONE. `0 2 * * *` is meant to be 02:00
 * in Tehran; evaluated in UTC it would fire at 05:30 local, which is neither
 * quiet nor what the administrator configured.
 *
 * A missed window is caught up, not skipped: the row for 02:00 keeps its past
 * `runAt`, so an API that was down until 03:00 runs the sync when it returns.
 * Only one row exists per occurrence, so a long outage produces one late run
 * rather than a thundering herd of every night it missed.
 */
import { Injectable, Logger } from '@nestjs/common';

import cronParser from 'cron-parser';

import { JobsService } from './jobs.service.js';

export interface ScheduleDefinition {
  readonly name: string;
  readonly cron: string;
  readonly timezone: string;
}

@Injectable()
export class JobsScheduler {
  private readonly logger = new Logger(JobsScheduler.name);
  private readonly schedules: ScheduleDefinition[] = [];

  constructor(private readonly jobs: JobsService) {}

  register(definition: ScheduleDefinition): void {
    this.schedules.push(definition);
    this.logger.log(
      { job: definition.name, pattern: definition.cron, timezone: definition.timezone },
      'Schedule registered',
    );
  }

  /** Idempotent: safe to call on every maintenance beat, and on every replica. */
  async ensureScheduled(): Promise<void> {
    for (const definition of this.schedules) {
      try {
        const occurrence = this.nextOccurrence(definition);
        const { deduped } = await this.jobs.enqueue({
          name: definition.name,
          data: { trigger: 'cron' },
          runAt: occurrence,
          dedupeKey: `${definition.name}@${occurrence.toISOString()}`,
        });
        if (!deduped) {
          this.logger.log({ job: definition.name, runAt: occurrence.toISOString() }, 'Next run scheduled');
        }
      } catch (error) {
        // One malformed pattern must not stop the others from being scheduled.
        this.logger.error({ err: error, job: definition.name }, 'Could not schedule next run');
      }
    }
  }

  private nextOccurrence(definition: ScheduleDefinition): Date {
    const expression = cronParser.parseExpression(definition.cron, {
      currentDate: new Date(),
      tz: definition.timezone,
    });
    return expression.next().toDate();
  }
}
