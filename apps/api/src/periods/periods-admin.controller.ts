/**
 * Opening the allowance period by hand.
 *
 * The cron opens each month on its first day. This exists for the two occasions
 * the cron cannot serve: the FIRST period on a new deployment, which would
 * otherwise mean nobody can give anything until the first of next month; and a
 * month whose rollover did not run because the worker was down.
 *
 * Enqueued rather than run inline for the same reason the directory sync is —
 * granting every person is a row lock each and a long-held HTTP connection is
 * the wrong place for it. The response carries a job id.
 */
import { Controller, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles } from '../auth/auth.decorators.js';
import { JobsService } from '../jobs/jobs.service.js';
import { JobsWorker } from '../jobs/jobs.worker.js';
import { JOB_PERIOD_ROLLOVER } from './period-rollover.job.js';
import type { Principal } from '../auth/principal.service.js';

@ApiTags('admin')
@Controller('admin/periods')
export class PeriodsAdminController {
  constructor(
    private readonly jobs: JobsService,
    private readonly worker: JobsWorker,
  ) {}

  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @Post('rollover')
  @ApiOperation({
    summary: 'Open the current period and grant everyone their allowance',
    description:
      'Idempotent: a person who already has a grant for this period is skipped, so running it twice does not pay twice. Queued rather than run inline.',
  })
  async rollover(@CurrentUser() principal: Principal) {
    const { id } = await this.jobs.enqueue({
      name: JOB_PERIOD_ROLLOVER,
      data: { actorId: principal.user.id },
    });
    // Poke the worker, so the administrator who pressed the button does not wait
    // out a poll interval before anything happens.
    this.worker.notify();
    return { jobId: id };
  }
}
