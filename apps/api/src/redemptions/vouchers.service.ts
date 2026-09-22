/**
 * The café counter (feature 6, note 3).
 *
 * Two operations, and the interesting one is only three lines long.
 *
 * BURNING is a single conditional UPDATE. Two baristas scanning the same QR within
 * the same few milliseconds are two transactions on two connections against one row:
 * under READ COMMITTED the second blocks on the row lock, then re-evaluates the
 * WHERE clause against the committed row, matches nothing, and updates zero rows —
 * so it knows it lost without an application check, an advisory lock, or a
 * SELECT-then-UPDATE window. Expiry is part of the same predicate on purpose;
 * checking it separately would reintroduce the window it exists to close.
 *
 * This is the same statement the integration suite has proven since the café flow
 * was designed (`test/setup/cafe.ts`), lifted into the service that now serves it.
 *
 * THE SWEEP releases holds for vouchers nobody presented. A voucher that expires is
 * not a loss — the coins go back — but nothing refunds them until this runs, which
 * is why it is idempotent and safe to run on a short cron.
 */
import { Injectable, Logger } from '@nestjs/common';

import { Prisma } from '../generated/prisma/client.js';
import { AUDIT_ACTIONS, AuditService } from '../audit/audit.service.js';
import { AppException } from '../common/errors.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { heldWalletOf } from '../wallets/ensure-wallet.js';
import { SettlementService } from '../settlement/settlement.service.js';
import type { RequestFingerprint } from '../audit/audit.service.js';

export interface BurnResult {
  redemptionId: string;
  userId: string;
  displayName: string;
  rewardTitle: unknown;
  cost: number;
}

@Injectable()
export class VouchersService {
  private readonly logger = new Logger(VouchersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settlement: SettlementService,
  ) {}

  /**
   * Looks a code up without consuming it, so the counter can show what it is about
   * to hand over.
   *
   * Deliberately does NOT say whether a code exists but is already burned versus
   * never existed — both are "not valid". The counter device sits in a public space
   * and the distinction is only useful to somebody guessing codes.
   */
  async peek(code: string) {
    const voucher = await this.prisma.db.redemptionVoucher.findUnique({
      where: { code: code.trim().toUpperCase() },
      select: {
        expiresAt: true,
        redeemedAt: true,
        redemption: {
          select: {
            id: true,
            cost: true,
            user: { select: { displayName: true } },
            reward: { select: { title: true } },
          },
        },
      },
    });

    // Two statements rather than one condition: `prefer-optional-chain` wants
    // `voucher?.redeemedAt`, which reads fine and then destroys the narrowing every
    // line below depends on. A lint rule is not worth a cast.
    if (voucher === null) throw new AppException('NOT_FOUND', 'That code is not valid');
    if (voucher.redeemedAt !== null || voucher.expiresAt <= new Date()) {
      throw new AppException('NOT_FOUND', 'That code is not valid');
    }

    return {
      displayName: voucher.redemption.user.displayName,
      rewardTitle: voucher.redemption.reward.title,
      cost: voucher.redemption.cost,
      expiresAt: voucher.expiresAt,
    };
  }

  /**
   * Burns a voucher: claim it, settle the hold, mark the redemption fulfilled.
   *
   * All in one transaction, so a loser rolls back cleanly rather than leaving a
   * half-spent coffee behind.
   */
  async burn(
    code: string,
    operatorId: string,
    note: string | null,
    fingerprint: RequestFingerprint,
  ): Promise<BurnResult> {
    const normalised = code.trim().toUpperCase();

    const result = await this.prisma.db.$transaction(async (tx) => {
      // THE guard. One statement, no window.
      const claimed = await tx.$queryRaw<{ id: string; redemptionId: string }[]>(Prisma.sql`
        UPDATE "RedemptionVoucher"
           SET "redeemedAt" = now(), "redeemedById" = ${operatorId}::uuid, "counterNote" = ${note}
         WHERE "code" = ${normalised}
           AND "redeemedAt" IS NULL
           AND "expiresAt" > now()
        RETURNING "id", "redemptionId"
      `);

      const voucher = claimed[0];
      if (voucher === undefined) throw new AppException('NOT_FOUND', 'That code is not valid');

      const redemption = await tx.redemption.findUniqueOrThrow({
        where: { id: voucher.redemptionId },
        select: {
          id: true,
          userId: true,
          cost: true,
          user: { select: { displayName: true } },
          reward: { select: { title: true, vendorId: true } },
        },
      });

      await tx.redemption.update({
        where: { id: redemption.id },
        data: { status: 'FULFILLED', fulfilledAt: new Date() },
      });

      const period = await tx.allowancePeriod.findFirst({
        where: { status: 'OPEN' },
        select: { id: true },
      });

      /*
       * The wallet holding these coins, addressed by id.
       *
       * The decrement used to be an `updateMany` filtered on the user plus the open
       * period — and with no period open that filter is the user alone, so burning
       * one coffee rewrote `heldBalance` on every wallet that person had ever had.
       * A counter that keeps working when the rollover has not run is worth having;
       * one that edits closed months to do it is not.
       */
      const wallet = await heldWalletOf(tx, redemption.userId, period?.id ?? null);

      const [locked] =
        wallet === null
          ? []
          : await tx.$queryRaw<{ earnedBalance: number }[]>(Prisma.sql`
              SELECT "earnedBalance" FROM "Wallet" WHERE "id" = ${wallet.id}::uuid FOR UPDATE
            `);

      // Zero delta: the coins left at hold. This records the transition.
      await tx.ledgerEntry.create({
        data: {
          userId: redemption.userId,
          wallet: 'EARNED',
          type: 'REDEEM',
          delta: 0,
          balanceAfter: locked?.earnedBalance ?? 0,
          refType: 'Redemption',
          refId: redemption.id,
          ...(period === null ? {} : { periodId: period.id }),
        },
      });

      if (wallet !== null) {
        await tx.wallet.update({
          where: { id: wallet.id },
          data: { heldBalance: { decrement: redemption.cost }, version: { increment: 1 } },
        });
      }

      /**
       * The supplier earns what the employee spent, in THIS transaction.
       *
       * The coffee being marked served and the café being credited for it are one
       * fact. Crediting afterwards, outside the transaction, would mean a crash in
       * between leaves a café that has handed over a drink with nothing on record
       * to settle — and nothing to reconcile it against, because the burn itself
       * committed. A reward with no supplier credits nobody, which is correct for
       * the rewards that predate vendors.
       */
      await this.settlement.creditSale(tx, {
        vendorId: redemption.reward.vendorId,
        coins: redemption.cost,
        redemptionId: redemption.id,
      });

      return {
        redemptionId: redemption.id,
        userId: redemption.userId,
        displayName: redemption.user.displayName,
        rewardTitle: redemption.reward.title,
        cost: redemption.cost,
      } satisfies BurnResult;
    });

    await this.audit.record({
      action: AUDIT_ACTIONS.voucherBurned,
      entityType: 'Redemption',
      entityId: result.redemptionId,
      actorId: operatorId,
      after: { cost: result.cost, userId: result.userId },
      fingerprint,
    });

    return result;
  }

  /**
   * Refunds every voucher that expired unburned.
   *
   * Idempotent by construction: a voucher is only picked up while its redemption is
   * still APPROVED, and the first thing this does is move it to CANCELLED. Two
   * concurrent sweeps, or a crash halfway through, converge on one refund each — and
   * the ledger's `@@unique([userId, type, refType, refId])` is the backstop if that
   * reasoning is ever wrong.
   *
   * Failures are counted, not thrown: one bad row must not strand the other
   * forty people's coins.
   */
  async sweepExpired(now: Date = new Date()): Promise<{ refunded: number; failed: number }> {
    const expired = await this.prisma.db.redemptionVoucher.findMany({
      where: {
        redeemedAt: null,
        expiresAt: { lte: now },
        redemption: { status: 'APPROVED' },
      },
      select: { id: true, redemption: { select: { id: true, userId: true, cost: true } } },
      take: 500,
    });

    let refunded = 0;
    let failed = 0;

    for (const voucher of expired) {
      try {
        await this.prisma.db.$transaction(async (tx) => {
          const claimed = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
            UPDATE "Redemption"
               SET "status" = 'CANCELLED', "cancelledAt" = now(), "updatedAt" = now()
             WHERE "id" = ${voucher.redemption.id}::uuid AND "status" = 'APPROVED'
            RETURNING "id"
          `);
          if (claimed[0] === undefined) return; // another sweep got there first

          const period = await tx.allowancePeriod.findFirst({
            where: { status: 'OPEN' },
            select: { id: true },
          });
          if (period === null) throw new AppException('FEATURE_DISABLED', 'No open period');

          const [wallet] = await tx.$queryRaw<{ earnedBalance: number }[]>(Prisma.sql`
            SELECT "earnedBalance" FROM "Wallet"
            WHERE "userId" = ${voucher.redemption.userId}::uuid AND "periodId" = ${period.id}::uuid
            FOR UPDATE
          `);

          await tx.ledgerEntry.create({
            data: {
              userId: voucher.redemption.userId,
              wallet: 'EARNED',
              type: 'REFUND',
              delta: voucher.redemption.cost,
              balanceAfter: (wallet?.earnedBalance ?? 0) + voucher.redemption.cost,
              refType: 'Redemption',
              refId: voucher.redemption.id,
              periodId: period.id,
              reason: 'Voucher expired unclaimed',
            },
          });

          await tx.wallet.update({
            where: { userId_periodId: { userId: voucher.redemption.userId, periodId: period.id } },
            data: {
              earnedBalance: { increment: voucher.redemption.cost },
              heldBalance: { decrement: voucher.redemption.cost },
              version: { increment: 1 },
            },
          });

          refunded++;
        });
      } catch (error) {
        failed++;
        this.logger.error(
          { err: error, redemptionId: voucher.redemption.id },
          'Failed to refund an expired voucher',
        );
      }
    }

    if (refunded > 0 || failed > 0) {
      this.logger.log({ refunded, failed }, 'Expired voucher sweep complete');
    }
    return { refunded, failed };
  }
}
