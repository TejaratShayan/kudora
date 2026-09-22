import { Module } from '@nestjs/common';

import { CelebrationsController } from './celebrations.controller.js';
import { CelebrationsJob } from './celebrations.job.js';
import { CelebrationsService } from './celebrations.service.js';
import { JobsModule } from '../jobs/jobs.module.js';

/**
 * Company-funded celebration grants (feature 7).
 *
 * Exported so the scheduled job and the admin "run now" endpoint share one
 * implementation — a second code path that creates coins is a second place for a
 * double-payment bug to live.
 */
@Module({
  imports: [JobsModule],
  controllers: [CelebrationsController],
  providers: [CelebrationsService, CelebrationsJob],
  exports: [CelebrationsService],
})
export class CelebrationsModule {}
