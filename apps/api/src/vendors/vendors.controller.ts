/**
 * `/vendors` (public read) and `/admin/vendors` (writes) — feature 1.
 *
 * The split is not cosmetic. The storefront list is read by every employee on every
 * visit to the rewards page and returns only what a shopper needs: name, logo, and
 * how many items. The admin list returns contact details and retired suppliers,
 * which is exactly the information that should not be on a page everybody loads.
 */
import { Body, Controller, Delete, Get, Param, Patch, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { fingerprintOf } from '../audit/audit.service.js';
import { CurrentUser, Roles } from '../auth/auth.decorators.js';
import { ApiZodBody } from '../common/openapi/zod-api.decorators.js';
import {
  AssignRewardsDto,
  CreateVendorDto,
  UpdateVendorDto,
} from '../contracts/vendor.contracts.js';
import { AssignOperatorDto, UpdateVendorBankDto } from '../contracts/settlement.contracts.js';
import { VendorsService } from './vendors.service.js';
import type { Principal } from '../auth/principal.service.js';

@ApiTags('rewards')
@Controller('vendors')
export class VendorsController {
  constructor(private readonly vendors: VendorsService) {}

  @Get()
  @ApiOperation({
    summary: 'Suppliers you can filter the storefront by',
    description:
      'Active vendors that have at least one active reward. A supplier with nothing to sell is omitted rather than returned as a filter that always yields an empty grid.',
  })
  async list() {
    return this.vendors.listForStorefront();
  }
}

@ApiTags('admin')
@Controller('admin/vendors')
export class VendorsAdminController {
  constructor(private readonly vendors: VendorsService) {}

  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @Get()
  @ApiOperation({ summary: 'Every vendor, retired ones included, with reward counts' })
  async list() {
    return this.vendors.listForAdmin();
  }

  @Roles('SUPER_ADMIN')
  @Post()
  @ApiOperation({
    summary: 'Add a supplier',
    description:
      'The `default*` fields pre-fill the reward form and are never read at redemption time.',
  })
  @ApiZodBody(CreateVendorDto)
  async create(
    @Body() body: CreateVendorDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    return this.vendors.create(body, principal.user.id, fingerprintOf(request));
  }

  @Roles('SUPER_ADMIN')
  @Patch(':id')
  @ApiOperation({
    summary: 'Edit a supplier',
    description:
      'The slug is fixed — it appears in deep links. Changing a `default*` value affects the next reward created, never an existing one.',
  })
  @ApiZodBody(UpdateVendorDto)
  async update(
    @Param('id') id: string,
    @Body() body: UpdateVendorDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    return this.vendors.update(id, body, principal.user.id, fingerprintOf(request));
  }

  @Roles('SUPER_ADMIN')
  @Post('assign')
  @ApiOperation({
    summary: 'Move rewards to a supplier, or detach them',
    description: 'One statement for the batch, so a half-moved catalogue is not reachable.',
  })
  @ApiZodBody(AssignRewardsDto)
  async assign(
    @Body() body: AssignRewardsDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    return this.vendors.assignRewards(body, principal.user.id, fingerprintOf(request));
  }

  /**
   * Where this supplier's money goes.
   *
   * Its own endpoint, SUPER_ADMIN only, and never editable from the counter: the
   * café device sits in a public space, and an account number staff can change is
   * an account number that can be quietly redirected. The Sheba is checksum-
   * validated before it is stored.
   */
  @Roles('SUPER_ADMIN')
  @Patch(':id/bank')
  @ApiOperation({ summary: 'Set the bank account a supplier is paid into' })
  @ApiZodBody(UpdateVendorBankDto)
  async updateBank(
    @Param('id') id: string,
    @Body() body: UpdateVendorBankDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    return this.vendors.updateBank(id, body, principal.user.id, fingerprintOf(request));
  }

  /**
   * Which café staff act for this supplier — and therefore which counter can see
   * its balance and ask to be paid. Burning vouchers needs no assignment; reading
   * money does.
   */
  @Roles('SUPER_ADMIN')
  @Post(':id/operators')
  @ApiOperation({ summary: 'Link a café operator to this supplier' })
  @ApiZodBody(AssignOperatorDto)
  async assignOperator(
    @Param('id') id: string,
    @Body() body: AssignOperatorDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    return this.vendors.assignOperator(id, body.userId, principal.user.id, fingerprintOf(request));
  }

  @Roles('SUPER_ADMIN')
  @Delete(':id/operators/:userId')
  @ApiOperation({ summary: 'Unlink a café operator' })
  async removeOperator(
    @Param('id') id: string,
    @Param('userId') userId: string,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ): Promise<{ ok: true }> {
    await this.vendors.removeOperator(id, userId, principal.user.id, fingerprintOf(request));
    return { ok: true };
  }

  @Roles('SUPER_ADMIN')
  @Delete(':id')
  @ApiOperation({
    summary: 'Retire a supplier',
    description:
      'A vendor that supplies anything is retired, never deleted: the storefront stops offering it and every reward, redemption and voucher keeps its supplier on record. One that has never supplied anything is removed outright. The response says which happened.',
  })
  async retire(
    @Param('id') id: string,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    return this.vendors.retire(id, principal.user.id, fingerprintOf(request));
  }
}
