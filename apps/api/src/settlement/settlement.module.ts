/**
 * Supplier settlement.
 *
 * Exported rather than kept private because the burn path needs `creditSale`
 * inside its own transaction — the one place outside this module that moves a
 * supplier balance, and it does so through this service so the ledger row is
 * never skipped.
 */
import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { CounterSettlementController, PayoutsAdminController } from './settlement.controller.js';
import { SettlementService } from './settlement.service.js';

@Module({
  imports: [AuthModule],
  controllers: [CounterSettlementController, PayoutsAdminController],
  providers: [SettlementService],
  exports: [SettlementService],
})
export class SettlementModule {}
