/**
 * `/counter/*` — what the café itself can see and do, and `/admin/payouts/*` —
 * what an administrator does about it.
 *
 * ── The counter is still the narrowest surface in the product ────────────────
 *
 * CAFE_OPERATOR could previously burn a voucher and nothing else, deliberately,
 * because the device runs on a counter in a public space where anybody can read
 * the screen. Adding a wallet widens that, so the widening is bounded on purpose:
 *
 *   - Every route here is scoped to the caller's OWN supplier, resolved from
 *     VendorOperator server-side. The vendor id is never taken from the request,
 *     so an operator cannot read another café's money by editing a URL.
 *   - The bank account comes back MASKED. The café never needs the digits — only
 *     an administrator sets them — and a full account number on a counter screen
 *     is readable by whoever is standing at the counter.
 *   - No employee balances, ids or departments appear in any response. The sales
 *     list carries a display name because the operator served that person and a
 *     "you rang that up twice" dispute is unresolvable without it.
 */
import { Body, Controller, Get, Param, Post, Query, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { coinsToToman, maskSheba } from '@kudora/shared';
import type { Request } from 'express';

import { fingerprintOf } from '../audit/audit.service.js';
import { CurrentUser, Roles } from '../auth/auth.decorators.js';
import { AppException } from '../common/errors.js';
import { ApiZodBody } from '../common/openapi/zod-api.decorators.js';
import {
  AdjustVendorDto,
  DecidePayoutDto,
  MarkPaidDto,
  RejectPayoutDto,
  RequestPayoutDto,
} from '../contracts/settlement.contracts.js';
import { SettlementService } from './settlement.service.js';
import type { Principal } from '../auth/principal.service.js';
import type { PayoutStatus } from '../generated/prisma/enums.js';


@ApiTags('counter')
@Controller('counter')
export class CounterSettlementController {
  constructor(private readonly settlement: SettlementService) {}

  @Roles('CAFE_OPERATOR', 'SUPER_ADMIN')
  @Get('wallet')
  @ApiOperation({
    summary: "This counter's coin balance and what it is worth",
    description:
      'Resolved from the operator’s supplier assignment, never from a parameter. An operator assigned to nothing gets a null vendor rather than an error — they can still burn vouchers.',
  })
  async wallet(@CurrentUser() principal: Principal) {
    const vendorId = await this.settlement.vendorForOperator(principal.user.id);
    const config = await this.settlement.config();

    if (vendorId === null) {
      return {
        vendor: null,
        coinBalance: 0,
        heldBalance: 0,
        valueToman: 0,
        ...config,
        bankIbanMasked: null,
        bankAccountHolder: null,
      };
    }

    const [vendor, balance] = await Promise.all([
      this.settlement.vendorProfile(vendorId),
      this.settlement.balanceOf(vendorId),
    ]);

    return {
      vendor,
      coinBalance: balance.coinBalance,
      heldBalance: balance.heldBalance,
      /** Indicative only — a request freezes its own rate at the moment it is made. */
      valueToman: coinsToToman(balance.coinBalance, config.tomanPerKudo),
      ...config,
      bankIbanMasked: vendor.bankIban === null ? null : maskSheba(vendor.bankIban),
      bankAccountHolder: vendor.bankAccountHolder,
    };
  }

  @Roles('CAFE_OPERATOR', 'SUPER_ADMIN')
  @Get('sales')
  @ApiOperation({ summary: 'What has been served at this counter' })
  async sales(@CurrentUser() principal: Principal) {
    const vendorId = await this.requireVendor(principal.user.id);
    return this.settlement.salesFor(vendorId);
  }

  @Roles('CAFE_OPERATOR', 'SUPER_ADMIN')
  @Get('ledger')
  @ApiOperation({
    summary: 'Every coin movement for this supplier',
    description: 'Append-only. A balance that cannot be explained line by line is not a balance.',
  })
  async ledger(@CurrentUser() principal: Principal) {
    const vendorId = await this.requireVendor(principal.user.id);
    return this.settlement.ledgerFor(vendorId);
  }

  @Roles('CAFE_OPERATOR', 'SUPER_ADMIN')
  @Get('payouts')
  @ApiOperation({ summary: 'Payout requests made by this supplier' })
  async payouts(@CurrentUser() principal: Principal) {
    const vendorId = await this.requireVendor(principal.user.id);
    return this.settlement.payoutsFor(vendorId);
  }

  @Roles('CAFE_OPERATOR', 'SUPER_ADMIN')
  @Post('payouts')
  @ApiOperation({
    summary: 'Ask to convert coins into money',
    description:
      'The coins are held immediately, so a second request cannot promise the same balance. The rate is frozen onto the request — a later rate change never re-prices it.',
  })
  @ApiZodBody(RequestPayoutDto)
  async request(
    @Body() body: RequestPayoutDto,
    @CurrentUser() principal: Principal,
    @Req() req: Request,
  ) {
    const vendorId = await this.requireVendor(principal.user.id);
    return this.settlement.requestPayout(vendorId, body.coins, principal.user.id, fingerprintOf(req));
  }

  @Roles('CAFE_OPERATOR', 'SUPER_ADMIN')
  @Post('payouts/:id/cancel')
  @ApiOperation({
    summary: 'Withdraw a request that has not been decided',
    description: 'Releases the hold in full. Only possible while the request is still REQUESTED.',
  })
  async cancel(
    @Param('id') id: string,
    @CurrentUser() principal: Principal,
    @Req() req: Request,
  ): Promise<{ ok: true }> {
    const vendorId = await this.requireVendor(principal.user.id);
    await this.settlement.cancelPayout(id, vendorId, principal.user.id, fingerprintOf(req));
    return { ok: true };
  }

  /**
   * An operator nobody has assigned to a supplier has no wallet to look at. Told
   * plainly rather than shown an empty one, because the fix is an administrator's
   * to make and the message has to say so.
   */
  private async requireVendor(userId: string): Promise<string> {
    const vendorId = await this.settlement.vendorForOperator(userId);
    if (vendorId === null) {
      throw new AppException(
        'FORBIDDEN',
        'This account is not linked to a supplier. An administrator has to assign it.',
      );
    }
    return vendorId;
  }
}

@ApiTags('admin')
@Controller('admin/payouts')
export class PayoutsAdminController {
  constructor(private readonly settlement: SettlementService) {}

  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @Get()
  @ApiOperation({ summary: 'Payout requests across every supplier' })
  async list(@Query('status') status?: string) {
    return this.settlement.listPayouts(parsePayoutFilter(status));
  }

  @Roles('SUPER_ADMIN')
  @Post(':id/approve')
  @ApiOperation({
    summary: 'Agree to pay',
    description:
      'Does not move money. The coins stay held until the transfer is recorded, and an approved request can still be refused.',
  })
  @ApiZodBody(DecidePayoutDto)
  async approve(
    @Param('id') id: string,
    @Body() body: DecidePayoutDto,
    @CurrentUser() principal: Principal,
    @Req() req: Request,
  ): Promise<{ ok: true }> {
    await this.settlement.approve(id, body.note, principal.user.id, fingerprintOf(req));
    return { ok: true };
  }

  @Roles('SUPER_ADMIN')
  @Post(':id/reject')
  @ApiOperation({ summary: 'Refuse, and release the hold' })
  @ApiZodBody(RejectPayoutDto)
  async reject(
    @Param('id') id: string,
    @Body() body: RejectPayoutDto,
    @CurrentUser() principal: Principal,
    @Req() req: Request,
  ): Promise<{ ok: true }> {
    await this.settlement.reject(id, body.reason, principal.user.id, fingerprintOf(req));
    return { ok: true };
  }

  @Roles('SUPER_ADMIN')
  @Post(':id/paid')
  @ApiOperation({
    summary: 'Record the bank transfer',
    description:
      'The only irreversible step, and the only one that spends the coins. The reference is required so the payment can be matched to a statement line later.',
  })
  @ApiZodBody(MarkPaidDto)
  async paid(
    @Param('id') id: string,
    @Body() body: MarkPaidDto,
    @CurrentUser() principal: Principal,
    @Req() req: Request,
  ): Promise<{ ok: true }> {
    await this.settlement.markPaid(id, body.reference, principal.user.id, fingerprintOf(req));
    return { ok: true };
  }

  @Roles('SUPER_ADMIN')
  @Post('vendors/:id/adjust')
  @ApiOperation({
    summary: 'Correct a supplier balance by hand',
    description:
      'Posts a reasoned ADJUST entry rather than editing history — the ledger is append-only, and a correction is itself a fact worth recording.',
  })
  @ApiZodBody(AdjustVendorDto)
  async adjust(
    @Param('id') id: string,
    @Body() body: AdjustVendorDto,
    @CurrentUser() principal: Principal,
    @Req() req: Request,
  ): Promise<{ ok: true }> {
    await this.settlement.adjust(id, body.delta, body.note, principal.user.id, fingerprintOf(req));
    return { ok: true };
  }

  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @Get('vendors/:id/ledger')
  @ApiOperation({ summary: "One supplier's coin history" })
  async ledger(@Param('id') id: string) {
    return this.settlement.ledgerFor(id, 200);
  }
}

/** `?status=OPEN` is the queue an administrator actually works from. */
function parsePayoutFilter(value: string | undefined): PayoutStatus | 'OPEN' | undefined {
  if (value === undefined || value === '') return undefined;
  const upper = value.toUpperCase();
  if (upper === 'OPEN') return 'OPEN';
  const known: readonly string[] = ['REQUESTED', 'APPROVED', 'PAID', 'REJECTED', 'CANCELLED'];
  if (!known.includes(upper)) throw new AppException('VALIDATION_FAILED', 'Unknown status filter');
  return upper as PayoutStatus;
}
