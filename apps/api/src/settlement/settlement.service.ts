/**
 * Supplier settlement: what the company owes a café, and paying it.
 *
 * The rules live in `@kudora/shared/rules/payouts`; this is the part that touches
 * the database. Three properties are load-bearing, and each one is the fix for a
 * specific way this goes wrong:
 *
 *   1. **Every balance change writes a ledger row in the same transaction.**
 *      `Vendor.coinBalance` is a derived cache, exactly as `Wallet` is of
 *      `LedgerEntry` (ADR-0001). A balance that can move without a corresponding
 *      row is a balance nobody can explain in three months, and this one is
 *      settled in real money.
 *
 *   2. **The vendor row is locked before it is read.** Two payout requests
 *      submitted at the same moment must not both read the same balance, both
 *      decide it is sufficient, and both write. `SELECT ... FOR UPDATE` is the
 *      same guard the coin-send path uses, for the same reason.
 *
 *   3. **Coins are held at request, not at payment.** An open request has already
 *      removed its coins from the available balance, so a café cannot request the
 *      same 5,000 coins twice while an administrator is deciding.
 */
import { Injectable, Logger } from '@nestjs/common';
import { checkPayoutRequest, coinsToToman, isValidSheba, normaliseSheba } from '@kudora/shared';
import type { PayoutRequestCheck } from '@kudora/shared';

import { AUDIT_ACTIONS, AuditService } from '../audit/audit.service.js';
import { AppException } from '../common/errors.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SETTING_KEYS, SettingsService } from '../settings/settings.service.js';
import type { RequestFingerprint } from '../audit/audit.service.js';
import type { TransactionClient } from '../prisma/prisma.service.js';
import type { PayoutStatus, VendorLedgerType } from '../generated/prisma/enums.js';

export interface PayoutConfig {
  readonly enabled: boolean;
  readonly tomanPerKudo: number;
  readonly minimumCoins: number;
}

interface VendorBalance {
  readonly coinBalance: number;
  readonly heldBalance: number;
}

/** Statuses whose coins are still reserved. */
const OPEN_STATUSES: readonly PayoutStatus[] = ['REQUESTED', 'APPROVED'];

@Injectable()
export class SettlementService {
  private readonly logger = new Logger(SettlementService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  async config(): Promise<PayoutConfig> {
    const [enabled, tomanPerKudo, minimumCoins] = await Promise.all([
      this.settings.getBoolean(SETTING_KEYS.payoutEnabled, false),
      this.settings.getInt(SETTING_KEYS.payoutTomanPerKudo, 1_000),
      this.settings.getInt(SETTING_KEYS.payoutMinimumCoins, 100),
    ]);
    return { enabled, tomanPerKudo, minimumCoins };
  }

  // ── Earning ────────────────────────────────────────────────────────────────

  /**
   * Credits a supplier for a burned voucher. Called INSIDE the burn transaction.
   *
   * Taking the caller's `tx` is the whole point: the coffee being marked served
   * and the café being credited for it are one fact, and a crash between them
   * would leave a café that has handed over a drink with nothing to show for it.
   * Nothing here can fail in a way that should abandon the burn — a reward with no
   * supplier simply credits nobody, which is the correct outcome for the rewards
   * that predate vendors.
   */
  async creditSale(
    tx: TransactionClient,
    input: { vendorId: string | null; coins: number; redemptionId: string },
  ): Promise<void> {
    if (input.vendorId === null || input.coins <= 0) return;
    await this.post(tx, {
      vendorId: input.vendorId,
      type: 'SALE',
      delta: input.coins,
      refType: 'Redemption',
      refId: input.redemptionId,
    });
  }

  // ── Requesting ─────────────────────────────────────────────────────────────

  async requestPayout(
    vendorId: string,
    coins: number,
    requestedById: string,
    fingerprint: RequestFingerprint,
  ): Promise<{ id: string }> {
    const config = await this.config();

    const payout = await this.prisma.db.$transaction(async (tx) => {
      const vendor = await this.lockVendor(tx, vendorId);

      const check = checkPayoutRequest({
        enabled: config.enabled,
        coins,
        available: vendor.coinBalance,
        minimumCoins: config.minimumCoins,
        hasBankDetails: vendor.bankIban !== null,
      });
      if (!check.ok) throw payoutRefusal(check);

      const created = await tx.vendorPayout.create({
        data: {
          vendorId,
          coins,
          // Frozen here, both of them. A later rate change must not re-price a
          // request the café made having read the old number off its own screen.
          rateTomanPerKudo: config.tomanPerKudo,
          amountToman: coinsToToman(coins, config.tomanPerKudo),
          bankAccountHolder: vendor.bankAccountHolder,
          bankIban: vendor.bankIban,
          requestedById,
        },
        select: { id: true },
      });

      await this.post(tx, {
        vendorId,
        type: 'PAYOUT_HOLD',
        delta: -coins,
        refType: 'VendorPayout',
        refId: created.id,
        actorId: requestedById,
      });
      await tx.vendor.update({
        where: { id: vendorId },
        data: { heldBalance: { increment: coins } },
      });

      return created;
    });

    await this.audit.record({
      action: AUDIT_ACTIONS.payoutRequested,
      entityType: 'VendorPayout',
      entityId: payout.id,
      actorId: requestedById,
      after: { vendorId, coins, rateTomanPerKudo: config.tomanPerKudo },
      fingerprint,
    });
    return payout;
  }

  /** The café withdrawing its own request, which is only possible before a decision. */
  async cancelPayout(
    payoutId: string,
    vendorId: string,
    actorId: string,
    fingerprint: RequestFingerprint,
  ): Promise<void> {
    await this.release(payoutId, {
      expect: ['REQUESTED'],
      next: 'CANCELLED',
      actorId,
      // Scoped to the café's own supplier: an operator must not be able to cancel
      // another café's request by guessing an id.
      vendorId,
    });
    await this.audit.record({
      action: AUDIT_ACTIONS.payoutCancelled,
      entityType: 'VendorPayout',
      entityId: payoutId,
      actorId,
      fingerprint,
    });
  }

  // ── Deciding ───────────────────────────────────────────────────────────────

  async approve(
    payoutId: string,
    note: string | null,
    actorId: string,
    fingerprint: RequestFingerprint,
  ): Promise<void> {
    const updated = await this.prisma.db.vendorPayout.updateMany({
      where: { id: payoutId, status: 'REQUESTED' },
      data: { status: 'APPROVED', decidedById: actorId, decidedAt: new Date(), decisionNote: note },
    });
    // Conditional update rather than read-then-write: two administrators opening
    // the same queue must not both be able to decide the same request.
    if (updated.count === 0) throw alreadySettled();

    await this.audit.record({
      action: AUDIT_ACTIONS.payoutApproved,
      entityType: 'VendorPayout',
      entityId: payoutId,
      actorId,
      after: { note },
      fingerprint,
    });
  }

  async reject(
    payoutId: string,
    reason: string,
    actorId: string,
    fingerprint: RequestFingerprint,
  ): Promise<void> {
    await this.release(payoutId, {
      // A payout can be refused after approval too: the money has not moved yet,
      // and "approved" is a promise, not a transfer.
      expect: ['REQUESTED', 'APPROVED'],
      next: 'REJECTED',
      actorId,
      note: reason,
    });
    await this.audit.record({
      action: AUDIT_ACTIONS.payoutRejected,
      entityType: 'VendorPayout',
      entityId: payoutId,
      actorId,
      after: { reason },
      fingerprint,
    });
  }

  /**
   * Records that the transfer has actually been made.
   *
   * This is the only step that spends the coins. Everything before it is
   * reversible; a bank transfer is not, which is why the reference is required —
   * a payment nobody can trace back to a statement line is a payment nobody can
   * prove happened.
   */
  async markPaid(
    payoutId: string,
    reference: string,
    actorId: string,
    fingerprint: RequestFingerprint,
  ): Promise<void> {
    await this.prisma.db.$transaction(async (tx) => {
      const settled = await tx.vendorPayout.updateMany({
        where: { id: payoutId, status: 'APPROVED' },
        data: { status: 'PAID', paidAt: new Date(), paymentReference: reference },
      });
      if (settled.count === 0) throw alreadySettled();

      const payout = await tx.vendorPayout.findUniqueOrThrow({
        where: { id: payoutId },
        select: { vendorId: true, coins: true },
      });

      await this.lockVendor(tx, payout.vendorId);
      // Zero delta: the coins left the balance at hold. This records the
      // transition, exactly as REDEEM does for an employee redemption.
      await this.post(tx, {
        vendorId: payout.vendorId,
        type: 'PAYOUT',
        delta: 0,
        refType: 'VendorPayout',
        refId: payoutId,
        actorId,
      });
      await tx.vendor.update({
        where: { id: payout.vendorId },
        data: { heldBalance: { decrement: payout.coins } },
      });
    });

    await this.audit.record({
      action: AUDIT_ACTIONS.payoutPaid,
      entityType: 'VendorPayout',
      entityId: payoutId,
      actorId,
      after: { reference },
      fingerprint,
    });
  }

  /** Manual correction. Always reasoned, always a ledger row. */
  async adjust(
    vendorId: string,
    delta: number,
    note: string,
    actorId: string,
    fingerprint: RequestFingerprint,
  ): Promise<void> {
    await this.prisma.db.$transaction(async (tx) => {
      const vendor = await this.lockVendor(tx, vendorId);
      if (vendor.coinBalance + delta < 0) {
        throw new AppException('CONFLICT', 'That would take the supplier below zero.');
      }
      await this.post(tx, { vendorId, type: 'ADJUST', delta, note, actorId });
    });

    await this.audit.record({
      action: AUDIT_ACTIONS.payoutAdjusted,
      entityType: 'Vendor',
      entityId: vendorId,
      actorId,
      after: { delta, note },
      fingerprint,
    });
  }

  // ── Reading ────────────────────────────────────────────────────────────────

  /** The supplier identity the counter is allowed to see. */
  async vendorProfile(vendorId: string) {
    return this.prisma.db.vendor.findUniqueOrThrow({
      where: { id: vendorId },
      select: {
        id: true,
        name: true,
        logoUrl: true,
        bankName: true,
        bankAccountHolder: true,
        bankIban: true,
      },
    });
  }

  async balanceOf(vendorId: string): Promise<VendorBalance> {
    const vendor = await this.prisma.db.vendor.findUniqueOrThrow({
      where: { id: vendorId },
      select: { coinBalance: true, heldBalance: true },
    });
    return vendor;
  }

  async ledgerFor(vendorId: string, take = 50) {
    return this.prisma.db.vendorLedgerEntry.findMany({
      where: { vendorId },
      orderBy: { createdAt: 'desc' },
      take,
      select: {
        id: true,
        type: true,
        delta: true,
        balanceAfter: true,
        note: true,
        refType: true,
        refId: true,
        createdAt: true,
      },
    });
  }

  /**
   * What was sold at this supplier's counter.
   *
   * Includes the buyer's display name: the operator served them and saw it at the
   * counter, and a burn dispute ("that was rung up twice") is unresolvable without
   * it. It is deliberately the display name only — no department, no balance, no
   * user id, nothing the counter device has any use for.
   */
  async salesFor(vendorId: string, take = 50) {
    return this.prisma.db.redemption.findMany({
      where: { status: 'FULFILLED', reward: { vendorId } },
      orderBy: { fulfilledAt: 'desc' },
      take,
      select: {
        id: true,
        cost: true,
        fulfilledAt: true,
        user: { select: { displayName: true } },
        reward: { select: { title: true } },
        voucher: { select: { redeemedBy: { select: { displayName: true } } } },
      },
    });
  }

  async payoutsFor(vendorId: string, take = 50) {
    return this.prisma.db.vendorPayout.findMany({
      where: { vendorId },
      orderBy: { createdAt: 'desc' },
      take,
      select: PAYOUT_SELECT,
    });
  }

  async listPayouts(status: PayoutStatus | 'OPEN' | undefined, take = 100) {
    const where =
      status === undefined
        ? {}
        : status === 'OPEN'
          ? { status: { in: [...OPEN_STATUSES] } }
          : { status };
    return this.prisma.db.vendorPayout.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take,
      select: { ...PAYOUT_SELECT, vendor: { select: { id: true, name: true, bankName: true } } },
    });
  }

  /** Which supplier this operator acts for, or null. */
  async vendorForOperator(userId: string): Promise<string | null> {
    const row = await this.prisma.db.vendorOperator.findFirst({
      where: { userId, vendor: { isActive: true } },
      orderBy: { createdAt: 'asc' },
      select: { vendorId: true },
    });
    return row?.vendorId ?? null;
  }

  // ── Internals ──────────────────────────────────────────────────────────────

  /**
   * Locks the vendor row and returns what the caller needs to decide.
   *
   * `FOR UPDATE` before any balance is read, never after: a check made against an
   * unlocked read is a check made against a number that may already be stale.
   */
  private async lockVendor(tx: TransactionClient, vendorId: string) {
    const rows = await tx.$queryRaw<
      { coinBalance: number; heldBalance: number; bankIban: string | null; bankAccountHolder: string | null }[]
    >(Prisma.sql`
      SELECT "coinBalance", "heldBalance", "bankIban", "bankAccountHolder"
        FROM "Vendor" WHERE "id" = ${vendorId}::uuid
       FOR UPDATE
    `);
    const vendor = rows[0];
    if (vendor === undefined) throw new AppException('NOT_FOUND', 'No such supplier.');
    return vendor;
  }

  /**
   * The only way a supplier balance moves: one ledger row, one cache update, both
   * inside the caller's transaction.
   */
  private async post(
    tx: TransactionClient,
    input: {
      vendorId: string;
      type: VendorLedgerType;
      delta: number;
      refType?: string;
      refId?: string;
      note?: string;
      actorId?: string;
    },
  ): Promise<void> {
    const [updated] = await tx.$queryRaw<{ coinBalance: number }[]>(Prisma.sql`
      UPDATE "Vendor" SET "coinBalance" = "coinBalance" + ${input.delta}, "updatedAt" = now()
       WHERE "id" = ${input.vendorId}::uuid
      RETURNING "coinBalance"
    `);
    if (updated === undefined) throw new AppException('NOT_FOUND', 'No such supplier.');

    await tx.vendorLedgerEntry.create({
      data: {
        vendorId: input.vendorId,
        type: input.type,
        delta: input.delta,
        balanceAfter: updated.coinBalance,
        ...(input.refType === undefined ? {} : { refType: input.refType }),
        ...(input.refId === undefined ? {} : { refId: input.refId }),
        ...(input.note === undefined ? {} : { note: input.note }),
        ...(input.actorId === undefined ? {} : { actorId: input.actorId }),
      },
    });
  }

  /**
   * Returns a held payout's coins to the supplier and closes it.
   *
   * Shared by cancel and reject because they differ only in who did it and what it
   * is called afterwards — the money movement is identical, and writing it twice
   * is how one of them ends up forgetting the refund.
   */
  private async release(
    payoutId: string,
    options: {
      expect: readonly PayoutStatus[];
      next: 'CANCELLED' | 'REJECTED';
      actorId: string;
      note?: string;
      vendorId?: string;
    },
  ): Promise<void> {
    await this.prisma.db.$transaction(async (tx) => {
      const closed = await tx.vendorPayout.updateMany({
        where: {
          id: payoutId,
          status: { in: [...options.expect] },
          ...(options.vendorId === undefined ? {} : { vendorId: options.vendorId }),
        },
        data: {
          status: options.next,
          decidedById: options.actorId,
          decidedAt: new Date(),
          ...(options.note === undefined ? {} : { decisionNote: options.note }),
        },
      });
      if (closed.count === 0) throw alreadySettled();

      const payout = await tx.vendorPayout.findUniqueOrThrow({
        where: { id: payoutId },
        select: { vendorId: true, coins: true },
      });

      await this.lockVendor(tx, payout.vendorId);
      await this.post(tx, {
        vendorId: payout.vendorId,
        type: 'PAYOUT_REFUND',
        delta: payout.coins,
        refType: 'VendorPayout',
        refId: payoutId,
        actorId: options.actorId,
      });
      await tx.vendor.update({
        where: { id: payout.vendorId },
        data: { heldBalance: { decrement: payout.coins } },
      });
    });
  }

  /** Validates and normalises bank details before they are stored. */
  static normaliseBankDetails(iban: string | null | undefined): string | null | undefined {
    if (iban === null || iban === undefined) return iban;
    const normalised = normaliseSheba(iban);
    if (!isValidSheba(normalised)) {
      throw new AppException(
        'VALIDATION_FAILED',
        'That is not a valid Sheba number. Check the digits — the checksum does not match.',
      );
    }
    return normalised;
  }
}

const PAYOUT_SELECT = {
  id: true,
  status: true,
  coins: true,
  rateTomanPerKudo: true,
  amountToman: true,
  bankAccountHolder: true,
  bankIban: true,
  decisionNote: true,
  paymentReference: true,
  createdAt: true,
  decidedAt: true,
  paidAt: true,
  requestedBy: { select: { displayName: true } },
  decidedBy: { select: { displayName: true } },
} as const;

/** One place that turns a rule refusal into the message the café reads. */
function payoutRefusal(check: Extract<PayoutRequestCheck, { ok: false }>): AppException {
  switch (check.reason) {
    case 'PAYOUTS_DISABLED':
      return new AppException('FEATURE_DISABLED', 'Payouts are not switched on.');
    case 'NO_BANK_DETAILS':
      return new AppException(
        'CONFLICT',
        'No bank account is on file for this supplier. An administrator has to add one.',
      );
    case 'BELOW_MINIMUM':
      return new AppException('VALIDATION_FAILED', 'That is below the minimum payout.', {
        minimumCoins: check.minimumCoins,
      });
    case 'INSUFFICIENT_BALANCE':
      return new AppException('CONFLICT', 'That is more than the available balance.', {
        available: check.available,
      });
    default:
      return new AppException('VALIDATION_FAILED', 'That is not a valid amount.');
  }
}

/**
 * Deliberately the same message for "already paid", "already rejected" and "does
 * not exist". The caller is an administrator looking at a stale list; what they
 * need to know is to refresh it, not the internal state machine.
 */
function alreadySettled(): AppException {
  return new AppException('CONFLICT', 'That request has already been settled. Refresh the list.');
}
