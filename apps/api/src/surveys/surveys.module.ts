import { Module } from '@nestjs/common';

import { SurveysAdminController, SurveysController } from './surveys.controller.js';
import { SurveysService } from './surveys.service.js';

/**
 * Feature 9. Exported because the scoring job runs from the queue worker as well as
 * from the admin surface — and a second implementation of "award this badge" is a
 * second place for a double-award bug to live.
 */
@Module({
  controllers: [SurveysController, SurveysAdminController],
  providers: [SurveysService],
  exports: [SurveysService],
})
export class SurveysModule {}
