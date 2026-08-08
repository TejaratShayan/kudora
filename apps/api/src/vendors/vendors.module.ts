import { Module } from '@nestjs/common';

import { VendorsAdminController, VendorsController } from './vendors.controller.js';
import { VendorsService } from './vendors.service.js';

/**
 * Feature 1. Two controllers, one service: the public storefront filter and the
 * admin surface answer different questions about the same rows, and the difference
 * is which columns each is allowed to return.
 */
@Module({
  controllers: [VendorsController, VendorsAdminController],
  providers: [VendorsService],
  exports: [VendorsService],
})
export class VendorsModule {}
