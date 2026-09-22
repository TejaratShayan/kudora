import { Module } from '@nestjs/common';

import {
  RedemptionsAdminController,
  RedemptionsController,
  VouchersController,
} from './redemptions.controller.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { SettlementModule } from '../settlement/settlement.module.js';
import { RedemptionsService } from './redemptions.service.js';
import { VoucherSweepJob } from './voucher-sweep.job.js';
import { VouchersService } from './vouchers.service.js';

/**
 * Feature 6 — the redemption lifecycle, including the café counter.
 *
 * `VouchersService` is exported because the expiry sweep runs from the queue worker
 * as well as from the admin surface, and a second implementation of a refund is a
 * second place for a double-payment bug to live.
 */
@Module({
  // The burn credits the supplier in the same transaction, so settlement is a
  // dependency of the counter rather than something that observes it afterwards.
  imports: [SettlementModule, JobsModule],
  controllers: [RedemptionsController, RedemptionsAdminController, VouchersController],
  providers: [RedemptionsService, VouchersService, VoucherSweepJob],
  exports: [RedemptionsService, VouchersService],
})
export class RedemptionsModule {}
