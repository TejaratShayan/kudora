/**
 * `/redemptions` (mine), `/admin/redemptions` (the queue) and `/vouchers` (the
 * counter) — feature 6.
 *
 * THREE AUDIENCES, THREE ROLE SETS, and the narrowest one is the café counter:
 * CAFE_OPERATOR can burn a voucher and nothing else. It runs on a shared device in a
 * public space, so it gets exactly the capability it needs and no read access to
 * anybody's balance.
 */
import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { AUDIT_ACTIONS, AuditService, fingerprintOf } from '../audit/audit.service.js';
import { CurrentUser, Roles } from '../auth/auth.decorators.js';
import { AppException } from '../common/errors.js';
import { csvDocument } from '../common/csv.js';
import { ApiZodBody } from '../common/openapi/zod-api.decorators.js';
import {
  ApproveRedemptionDto,
  BulkDecisionDto,
  BurnVoucherDto,
  FulfilRedemptionDto,
  RejectRedemptionDto,
  RequestRedemptionDto,
  redemptionStatusSchema,
} from '../contracts/redemption.contracts.js';
import { RedemptionsService } from './redemptions.service.js';
import { VouchersService } from './vouchers.service.js';
import type { Principal } from '../auth/principal.service.js';
import type { RedemptionStatus } from '../generated/prisma/enums.js';

@ApiTags('rewards')
@Controller('redemptions')
export class RedemptionsController {
  constructor(private readonly redemptions: RedemptionsService) {}

  @Post()
  @ApiOperation({
    summary: 'Ask for a reward',
    description:
      'Coins are held immediately, not at approval — otherwise one balance could back ten pending requests. An instant-voucher item returns its code straight away. Send an Idempotency-Key: a retried tap must not charge twice.',
  })
  @ApiZodBody(RequestRedemptionDto)
  async request(
    @Body() body: RequestRedemptionDto,
    @CurrentUser() principal: Principal,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.redemptions.request(principal.user.id, body, idempotencyKey);
  }

  @Get('mine')
  @ApiOperation({ summary: 'My requests, newest first' })
  async mine(@CurrentUser() principal: Principal) {
    return this.redemptions.listForUser(principal.user.id);
  }

  @Post(':id/cancel')
  @ApiOperation({
    summary: 'Withdraw my own request',
    description:
      'Only while it is still waiting. Once approved, somebody has acted on it — ordered the item, booked the day — and unwinding that is a conversation rather than a button.',
  })
  async cancel(
    @Param('id') id: string,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    return this.redemptions.cancelOwn(id, principal.user.id, fingerprintOf(request));
  }
}

@ApiTags('admin')
@Controller('admin/redemptions')
export class RedemptionsAdminController {
  constructor(
    private readonly redemptions: RedemptionsService,
    private readonly audit: AuditService,
  ) {}

  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @Get()
  @ApiOperation({
    summary: 'The queue, oldest first',
    description: 'A queue people wait in is served in the order they joined it.',
  })
  async list(@Query('status') status?: string, @Query('limit') limit?: string) {
    const parsedLimit = Number(limit);
    return this.redemptions.listQueue({
      ...(status === undefined ? {} : { status: parseStatus(status) }),
      limit: Number.isInteger(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 200) : 100,
    });
  }

  /**
   * CSV export.
   *
   * `text/csv` plus `Content-Disposition: attachment` so a browser downloads it
   * rather than rendering it, and every cell goes through `csvCell`, which
   * neutralises the leading `=`/`+`/`-`/`@` that make a spreadsheet treat a display
   * name as a program. See common/csv.ts — the attack is worth reading once.
   */
  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @Get('export.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="redemptions.csv"')
  @ApiOperation({ summary: 'Export the queue as CSV' })
  async exportCsv(
    @CurrentUser() principal: Principal,
    @Req() request: Request,
    @Query('status') status?: string,
  ): Promise<string> {
    const rows = await this.redemptions.listQueue({
      ...(status === undefined ? {} : { status: parseStatus(status) }),
      limit: 5_000,
    });

    // Exporting is a data-egress event: this is every pending request with names and
    // amounts, leaving the system as a file. Who did it belongs in the trail.
    await this.audit.record({
      action: AUDIT_ACTIONS.redemptionExported,
      entityType: 'Redemption',
      actorId: principal.user.id,
      after: { rows: rows.length, status: status ?? 'all' },
      fingerprint: fingerprintOf(request),
    });

    return csvDocument(
      ['id', 'requested_at', 'person', 'username', 'reward', 'cost', 'status', 'decided_by', 'note'],
      rows.map((r) => [
        r.id,
        r.createdAt,
        r.user.displayName,
        r.user.samAccountName,
        (r.reward.title as { en?: string }).en ?? r.reward.slug,
        r.cost,
        r.status,
        r.approver?.displayName ?? '',
        r.decisionNote ?? '',
      ]),
    );
  }

  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @Post(':id/approve')
  @ApiOperation({ summary: 'Approve a request', description: 'No coins move — they left at hold.' })
  @ApiZodBody(ApproveRedemptionDto)
  async approve(
    @Param('id') id: string,
    @Body() body: ApproveRedemptionDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    return this.redemptions.approve(id, principal.user.id, body.decisionNote, fingerprintOf(request));
  }

  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @Post(':id/reject')
  @ApiOperation({
    summary: 'Reject a request and return the coins',
    description: 'The reason is mandatory: a refusal without one is just a silence.',
  })
  @ApiZodBody(RejectRedemptionDto)
  async reject(
    @Param('id') id: string,
    @Body() body: RejectRedemptionDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    return this.redemptions.reject(id, principal.user.id, body.decisionNote, fingerprintOf(request));
  }

  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @Post(':id/fulfil')
  @ApiOperation({
    summary: 'Mark an approved request as delivered',
    description: 'Where the hold finally settles, as a zero-delta REDEEM.',
  })
  @ApiZodBody(FulfilRedemptionDto)
  async fulfil(
    @Param('id') id: string,
    @Body() body: FulfilRedemptionDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    return this.redemptions.fulfil(id, principal.user.id, body.trackingRef, fingerprintOf(request));
  }

  /**
   * Bulk approve or reject.
   *
   * Each id is its own transaction, and the response reports each outcome. Running
   * the batch as one transaction would mean a single already-decided row rolls back
   * ninety-nine good decisions — and in a shared queue, "your colleague got to that
   * one first" is the normal case rather than an error.
   */
  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @Post('bulk')
  @ApiOperation({ summary: 'Approve or reject several requests' })
  @ApiZodBody(BulkDecisionDto)
  async bulk(
    @Body() body: BulkDecisionDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    const fingerprint = fingerprintOf(request);
    const results: Array<{ id: string; ok: boolean; reason?: string }> = [];

    for (const id of body.ids) {
      try {
        if (body.decision === 'APPROVE') {
          await this.redemptions.approve(id, principal.user.id, body.decisionNote, fingerprint);
        } else {
          await this.redemptions.reject(id, principal.user.id, body.decisionNote ?? '', fingerprint);
        }
        results.push({ id, ok: true });
      } catch (error) {
        results.push({
          id,
          ok: false,
          reason: error instanceof AppException ? error.message : 'Failed',
        });
      }
    }

    return { applied: results.filter((r) => r.ok).length, results };
  }
}

@ApiTags('rewards')
@Controller('vouchers')
export class VouchersController {
  constructor(private readonly vouchers: VouchersService) {}

  /**
   * CAFE_OPERATOR only, and that role can do nothing else in the product. The device
   * this runs on sits on a counter in a public space.
   */
  @Roles('CAFE_OPERATOR', 'SUPER_ADMIN')
  @Get(':code')
  @ApiOperation({
    summary: 'Check a code without consuming it',
    description:
      'Does not distinguish "already burned" from "never existed" — both are simply not valid. The difference is only useful to somebody guessing codes at a counter.',
  })
  async peek(@Param('code') code: string) {
    return this.vouchers.peek(code);
  }

  @Roles('CAFE_OPERATOR', 'SUPER_ADMIN')
  @Post('burn')
  @ApiOperation({
    summary: 'Burn a voucher at the counter',
    description:
      'A single conditional UPDATE claims it, so two simultaneous scans of the same QR cannot both succeed. Expiry is part of the same predicate.',
  })
  @ApiZodBody(BurnVoucherDto)
  async burn(
    @Body() body: BurnVoucherDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    return this.vouchers.burn(
      body.code,
      principal.user.id,
      body.counterNote,
      fingerprintOf(request),
    );
  }
}

function parseStatus(value: string): RedemptionStatus {
  const parsed = redemptionStatusSchema.safeParse(value.toUpperCase());
  if (!parsed.success) throw new AppException('VALIDATION_FAILED', 'Unknown status filter');
  return parsed.data;
}
