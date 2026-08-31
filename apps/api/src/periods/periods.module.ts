import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { PeriodRolloverJob } from './period-rollover.job.js';
import { PeriodRolloverService } from './period-rollover.service.js';
import { PeriodsAdminController } from './periods-admin.controller.js';

/** Feature 5 — the allowance period and the monthly grant. */
@Module({
  imports: [AuthModule, JobsModule],
  controllers: [PeriodsAdminController],
  providers: [PeriodRolloverService, PeriodRolloverJob],
  exports: [PeriodRolloverService],
})
export class PeriodsModule {}
