import { Module } from '@nestjs/common';

import { RewardsAdminController, RewardsController } from './rewards.controller.js';
import { RewardsService } from './rewards.service.js';

/**
 * Feature 5. Same split as vendors: the store and the catalogue admin are different
 * questions about the same rows, answered with different columns.
 */
@Module({
  controllers: [RewardsController, RewardsAdminController],
  providers: [RewardsService],
  exports: [RewardsService],
})
export class RewardsModule {}
