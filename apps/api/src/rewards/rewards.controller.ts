/**
 * `/rewards` (storefront) and `/admin/rewards` (catalogue admin) — feature 5.
 *
 * The storefront read is the first public rewards endpoint in the API; until now the
 * web app ran the store entirely from its mock client. It is department-aware, so
 * the response depends on who is asking — which is why it takes the principal rather
 * than being cacheable per-URL.
 */
import { Body, Controller, Get, Param, Patch, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { fingerprintOf } from '../audit/audit.service.js';
import { CurrentUser, Roles } from '../auth/auth.decorators.js';
import { ApiZodBody } from '../common/openapi/zod-api.decorators.js';
import { AdjustStockDto, CreateRewardDto, UpdateRewardDto } from '../contracts/reward.contracts.js';
import { RewardsService } from './rewards.service.js';
import type { Principal } from '../auth/principal.service.js';

@ApiTags('rewards')
@Controller('rewards')
export class RewardsController {
  constructor(private readonly rewards: RewardsService) {}

  @Get()
  @ApiOperation({
    summary: 'The store, as this person may see it',
    description:
      'Active rewards only. A reward restricted to certain departments is absent entirely for everyone else rather than shown as locked — an item you cannot have is not a nudge, it is noise.',
  })
  async list(@CurrentUser() principal: Principal) {
    return this.rewards.listForStorefront({ departmentId: principal.user.departmentId ?? null });
  }
}

@ApiTags('admin')
@Controller('admin/rewards')
export class RewardsAdminController {
  constructor(private readonly rewards: RewardsService) {}

  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @Get()
  @ApiOperation({ summary: 'Every reward, retired ones included, with redemption counts' })
  async list() {
    return this.rewards.listForAdmin();
  }

  @Roles('SUPER_ADMIN')
  @Post()
  @ApiOperation({ summary: 'Add a reward' })
  @ApiZodBody(CreateRewardDto)
  async create(
    @Body() body: CreateRewardDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    return this.rewards.create(body, principal.user.id, fingerprintOf(request));
  }

  @Roles('SUPER_ADMIN')
  @Patch(':id')
  @ApiOperation({
    summary: 'Edit a reward',
    description:
      'The slug is fixed — it appears in deep links. A price change applies to new requests only; anything already in the queue keeps the cost it was made at. Use the stock endpoint rather than setting `stock` here.',
  })
  @ApiZodBody(UpdateRewardDto)
  async update(
    @Param('id') id: string,
    @Body() body: UpdateRewardDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    return this.rewards.update(id, body, principal.user.id, fingerprintOf(request));
  }

  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @Post(':id/stock')
  @ApiOperation({
    summary: 'Adjust stock by a delta',
    description:
      'A delta rather than a value, so two admins correcting the same number from the same screen both land instead of one silently overwriting the other. HR_ADMIN may do this: restocking is an operational act, not a policy change.',
  })
  @ApiZodBody(AdjustStockDto)
  async adjustStock(
    @Param('id') id: string,
    @Body() body: AdjustStockDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    return this.rewards.adjustStock(id, body, principal.user.id, fingerprintOf(request));
  }

  @Roles('SUPER_ADMIN')
  @Post(':id/retire')
  @ApiOperation({
    summary: 'Retire a reward',
    description:
      'POST rather than DELETE, because nothing is deleted: `Redemption.rewardId` is required, so removing a reward would erase the record of what somebody spent their Kudos on. Retiring takes it out of the store and leaves every redemption, voucher and wishlist entry intact.',
  })
  async retire(
    @Param('id') id: string,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    return this.rewards.retire(id, principal.user.id, fingerprintOf(request));
  }
}
