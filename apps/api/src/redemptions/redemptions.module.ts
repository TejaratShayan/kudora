import { Module } from '@nestjs/common';

import {
  RedemptionsAdminController,
  RedemptionsController,
  VouchersController,
} from './redemptions.controller.js';
import { RedemptionsService } from './redemptions.service.js';
import { VouchersService } from './vouchers.service.js';

/**
 * Feature 6 — the redemption lifecycle, including the café counter.
 *
 * `VouchersService` is exported because the expiry sweep runs from the queue worker
 * as well as from the admin surface, and a second implementation of a refund is a
 * second place for a double-payment bug to live.
 */
@Module({
  controllers: [RedemptionsController, RedemptionsAdminController, VouchersController],
  providers: [RedemptionsService, VouchersService],
  exports: [RedemptionsService, VouchersService],
})
export class RedemptionsModule {}
