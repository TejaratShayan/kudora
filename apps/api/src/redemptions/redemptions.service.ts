/**
 * Redemptions — requesting, approving, fulfilling and refunding (feature 6).
 *
 * This is the last coin-moving surface in the product, and the only one where the
 * same coins change hands three times: held at request, spent at fulfilment,
 * returned on rejection or expiry. Everything below follows from one decision:
 *
 *     COINS ARE HELD AT REQUEST TIME, NOT AT APPROVAL.
 *
 * `REDEEM_HOLD` posts a negative delta against the EARNED wallet the moment somebody
 * asks. Without that, one balance backs ten pending requests and all ten can be
 * approved. It also means `earnedBalance` alone is the spendable figure — the coins
 * are gone the instant the request exists — which is why `heldBalance` is display-only
 * and must never be subtracted again.
 *
 * THE STATE MACHINE, and which ledger entry each edge posts:
 *
 *     REQUESTED --approve--> APPROVED --burn/fulfil--> FULFILLED   REDEEM (delta 0)
 *          |                     |
 *          |                     +--expire (voucher)--> CANCELLED  REFUND (+cost)
 *          +--reject-----------------------------------> REJECTED  REFUND (+cost)
 *          +--cancel (by the requester)-----------------> CANCELLED REFUND (+cost)
 *
 * `REDEEM` carries a delta of ZERO. The coins left at hold; this entry records the
 * transition so the ledger tells the whole story, and so SUM(delta) still equals the
 * wallet. Posting the cost again here would charge twice.
 *
 * EVERY TRANSITION IS A CONDITIONAL UPDATE. `WHERE id = ? AND status = ?` in the same
 * statement that writes the new status, so two admins clicking approve on the same
 * request race in the database and exactly one wins — the same technique as the
 * voucher claim, and for the same reason.
 */
import { Injectable, Logger } from '@nestjs/common';

import { CAFE_DEFAULTS, generateVoucherCode, voucherExpiresAt } from '@kudora/shared';

import { Prisma } from '../generated/prisma/client.js';
import { AUDIT_ACTIONS, AuditService } from '../audit/audit.service.js';
import { AppConfigService } from '../config/config.service.js';
import { randomBytes } from 'node:crypto';

import { AppException } from '../common/errors.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { dayKey, quarterKey } from '../common/time/company-time.js';
import type { RequestFingerprint } from '../audit/audit.service.js';
import { ensureWallet, heldWalletOf } from '../wallets/ensure-wallet.js';
import type { TransactionClient } from '../prisma/prisma.service.js';
import type { RedemptionStatus } from '../generated/prisma/enums.js';

export interface RequestResult {
  redemptionId: string;
  status: RedemptionStatus;
  cost: number;
  /** Present only for an instant voucher — the code to show at the counter. */
  voucher: { code: string; expiresAt: Date } | null;
  remainingBalance: number;
}

/**
 * Uniform float in [0, 1) from crypto bytes. Four bytes gives 2^32 buckets —
 * far finer than a 32-character alphabet needs — and the modulo-free division
 * keeps the distribution unbiased.
 */
function csprngUnit(): number {
  return randomBytes(4).readUInt32BE(0) / 0x1_0000_0000;
}

@Injectable()
export class RedemptionsService {
  private readonly logger = new Logger(RedemptionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly config: AppConfigService,
  ) {}

  // ── requesting ────────────────────────────────────────────────────────────

  /**
   * Asks for a reward. Holds the coins immediately.
   *
   * The whole thing runs in one transaction holding the requester's wallet row with
   * `FOR UPDATE`. That single lock does three jobs at once:
   *
   *   - it serialises this person's concurrent requests, so the balance check and the
   *     debit cannot interleave with another tab;
   *   - it makes the daily-limit count-then-insert safe, closing a race that was
   *     otherwise unfixable without a second lock (two "buy" taps 5ms apart could
   *     both see zero redemptions today and both succeed);
   *   - it orders stock decrements per user, while the stock CHECK constraint
   *     handles the cross-user case.
   */
  async request(
    userId: string,
    input: { rewardId: string; notes?: string | null },
    idempotencyKey?: string,
  ): Promise<RequestResult> {
    const now = new Date();
    const timeZone = this.config.company.timezone;

    const period = await this.prisma.db.allowancePeriod.findFirst({
      where: { status: 'OPEN' },
      select: { id: true },
    });
    if (period === null) {
      throw new AppException('FEATURE_DISABLED', 'No allowance period is currently open');
    }

    if (idempotencyKey !== undefined) {
      const replay = await this.replayOf(userId, idempotencyKey);
      if (replay !== null) return replay;
    }

    const result = await this.prisma.db.$transaction(async (tx) => {
      // The lock, taken before anything is read. The wallet is ensured first so a
      // user with none this period has a row to lock — and so it carries their
      // earned balance forward rather than starting them at zero.
      await ensureWallet(tx, userId, period.id);
      const [wallet] = await tx.$queryRaw<{ earnedBalance: number }[]>(Prisma.sql`
        SELECT "earnedBalance" FROM "Wallet"
        WHERE "userId" = ${userId}::uuid AND "periodId" = ${period.id}::uuid
        FOR UPDATE
      `);
      const earnedBalance = wallet?.earnedBalance ?? 0;

      const reward = await tx.reward.findUnique({ where: { id: input.rewardId } });
      if (!reward?.isActive) {
        throw new AppException('NOT_FOUND', 'That reward is not available');
      }

      // Restriction list — empty means everybody. Checked here as well as in the
      // storefront query: a direct POST must not reach a reward the store hid.
      if (reward.visibleToDepartmentIds.length > 0) {
        const requester = await tx.user.findUniqueOrThrow({
          where: { id: userId },
          select: { departmentId: true },
        });
        const allowed =
          requester.departmentId !== null &&
          reward.visibleToDepartmentIds.includes(requester.departmentId);
        if (!allowed) throw new AppException('NOT_FOUND', 'That reward is not available');
      }

      if (earnedBalance < reward.cost) {
        throw new AppException(
          'VALIDATION_FAILED',
          `That costs ${reward.cost}ᵏ but you have ${earnedBalance}ᵏ`,
          { required: reward.cost, available: earnedBalance },
        );
      }

      if (reward.stock !== null && reward.stock <= 0) {
        throw new AppException('VALIDATION_FAILED', 'That one is out of stock');
      }

      const today = dayKey(now, timeZone);
      if (reward.dailyLimitPerUser !== null) {
        // Safe because this user's wallet row is locked above: a second request from
        // the same person waits here rather than counting the same zero.
        const todayCount = await tx.redemption.count({
          where: {
            userId,
            rewardId: reward.id,
            dayKey: today,
            // A cancelled or rejected request did not consume the allowance.
            status: { in: ['REQUESTED', 'APPROVED', 'FULFILLED'] },
          },
        });
        if (todayCount >= reward.dailyLimitPerUser) {
          throw new AppException(
            'RATE_LIMITED',
            `You have already had ${todayCount} today. The limit is ${reward.dailyLimitPerUser}.`,
            { limit: reward.dailyLimitPerUser, used: todayCount },
          );
        }
      }

      // An instant voucher never waits for a human: the code is issued now, which is
      // exactly why the catalogue refuses to mark one as requiring approval.
      const isInstant = reward.fulfillmentType === 'INSTANT_VOUCHER';
      const status: RedemptionStatus = reward.requiresApproval ? 'REQUESTED' : 'APPROVED';

      const redemption = await tx.redemption.create({
        data: {
          userId,
          rewardId: reward.id,
          // Snapshotted. A later price change never re-prices this request.
          cost: reward.cost,
          status,
          notes: input.notes ?? null,
          quarterKey: quarterKey(now, timeZone),
          dayKey: today,
          ...(status === 'APPROVED' ? { approvedAt: now } : {}),
        },
        select: { id: true },
      });

      if (reward.stock !== null) {
        // The CHECK constraint refuses to go below zero, which is what protects
        // against two different users racing for the last one.
        await tx.reward.update({
          where: { id: reward.id },
          data: { stock: { decrement: 1 } },
        });
      }

      const balanceAfter = earnedBalance - reward.cost;
      await tx.ledgerEntry.create({
        data: {
          userId,
          wallet: 'EARNED',
          type: 'REDEEM_HOLD',
          delta: -reward.cost,
          balanceAfter,
          refType: 'Redemption',
          refId: redemption.id,
          periodId: period.id,
        },
      });

      await tx.wallet.update({
        where: { userId_periodId: { userId, periodId: period.id } },
        data: {
          earnedBalance: { decrement: reward.cost },
          heldBalance: { increment: reward.cost },
          version: { increment: 1 },
        },
      });

      let voucher: { code: string; expiresAt: Date } | null = null;
      if (isInstant) {
        const ttl = reward.voucherTtlMinutes ?? CAFE_DEFAULTS.voucherTtlMinutes;
        const expiresAt = voucherExpiresAt(now, ttl);
        const row = await tx.redemptionVoucher.create({
          data: {
            redemptionId: redemption.id,
            code: await this.uniqueVoucherCode(tx),
            expiresAt,
          },
          select: { code: true, expiresAt: true },
        });
        voucher = row;
      }

      const requestResult = {
        redemptionId: redemption.id,
        status,
        cost: reward.cost,
        voucher,
        remainingBalance: balanceAfter,
      } satisfies RequestResult;

      /*
       * Recorded INSIDE the transaction, with the movement it describes.
       *
       * It used to be written afterwards, reasoning that a crash in the window cost
       * a replay rather than a double charge. That is backwards: the hold had
       * already committed, so a retry arriving with no key placed a second one and
       * took the coins twice. A key written inside is rolled back with a failed
       * request — which is correct, because there is then nothing to replay — and
       * committed with a successful one, which is what makes the retry safe.
       */
      if (idempotencyKey !== undefined) {
        await this.recordIdempotency(tx, userId, idempotencyKey, requestResult);
      }

      return requestResult;
    });

    return result;
  }

  /**
   * A voucher code nobody else holds.
   *
   * `generateVoucherCode` draws from a 32-character alphabet, so an 8-character code
   * is ~10^12 possibilities and a collision is vanishingly unlikely — but "unlikely"
   * on a unique column is a 500 for a real person buying a coffee. Retrying is
   * cheaper than explaining that.
   */
  private async uniqueVoucherCode(tx: TransactionClient): Promise<string> {
    const length = await this.settings.getInt(
      'cafe.voucherCodeLength',
      CAFE_DEFAULTS.voucherCodeLength,
    );

    for (let attempt = 0; attempt < 5; attempt++) {
      /**
       * The CSPRNG is passed HERE, not defaulted in the shared package — the
       * generator's `rng` parameter existed precisely for this, and the call
       * site was quietly falling through to `Math.random`. A voucher code is a
       * bearer credential for somebody's coffee; V8's PRNG state is
       * reconstructible from a handful of outputs, which turns "guess a code"
       * from 10^12 tries into arithmetic.
       */
      const code = generateVoucherCode(length, csprngUnit);
      const clash = await tx.redemptionVoucher.findUnique({
        where: { code },
        select: { id: true },
      });
      if (clash === null) return code;
      this.logger.warn({ attempt }, 'Voucher code collision; retrying');
    }
    throw new AppException('INTERNAL_ERROR', 'Could not issue a voucher code');
  }

  /**
   * A completed request replayed verbatim.
   *
   * Same shape as the send path: the stored response is returned rather than
   * re-derived, so a retried tap gets back the SAME voucher code. Re-deriving would
   * be worse than useless here — the counter has already been shown one code, and a
   * second lookup that produced a different one would be indistinguishable from a
   * double charge to the person holding the phone.
   */
  private async replayOf(userId: string, key: string): Promise<RequestResult | null> {
    const existing = await this.prisma.db.idempotencyKey.findUnique({
      where: { userId_key: { userId, key } },
      select: { responseBody: true, completedAt: true },
    });
    if (existing?.completedAt == null || existing.responseBody == null) return null;

    const stored = existing.responseBody as unknown as RequestResult;
    // `expiresAt` came back through JSON as a string; the caller's type says Date.
    return {
      ...stored,
      voucher:
        stored.voucher === null
          ? null
          : { ...stored.voucher, expiresAt: new Date(stored.voucher.expiresAt) },
    };
  }

  private async recordIdempotency(
    tx: TransactionClient,
    userId: string,
    key: string,
    result: RequestResult,
  ): Promise<void> {
    // `create`, not `upsert`: an upsert would update the row a concurrent retry
    // already wrote and place a second hold anyway, which is the failure this is
    // here to prevent. The insert makes `@@unique([userId, key])` the guard.
    await tx.idempotencyKey.create({
      data: {
        userId,
        key,
        endpoint: 'POST /redemptions',
        requestHash: '',
        statusCode: 201,
        responseBody: result as unknown as Prisma.InputJsonValue,
        completedAt: new Date(),
      },
    });
  }

  // ── the queue ─────────────────────────────────────────────────────────────

  async listForUser(userId: string) {
    return this.prisma.db.redemption.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: {
        reward: { select: { id: true, slug: true, title: true, category: true } },
        voucher: { select: { code: true, expiresAt: true, redeemedAt: true } },
      },
    });
  }

  async listQueue(filter: { status?: RedemptionStatus; limit: number }) {
    return this.prisma.db.redemption.findMany({
      where: filter.status === undefined ? {} : { status: filter.status },
      // Oldest first: a queue people wait in is served in the order they joined it.
      orderBy: { createdAt: 'asc' },
      take: filter.limit,
      include: {
        user: { select: { id: true, displayName: true, samAccountName: true } },
        reward: { select: { id: true, slug: true, title: true, cost: true } },
        approver: { select: { id: true, displayName: true } },
      },
    });
  }

  // ── decisions ─────────────────────────────────────────────────────────────

  /**
   * Approves a pending request.
   *
   * No coins move: they left at hold. This records who decided, and moves the
   * request into the state where it can be fulfilled.
   */
  async approve(
    id: string,
    actorId: string,
    note: string | null,
    fingerprint: RequestFingerprint,
  ) {
    return this.decide(id, actorId, note, fingerprint, 'APPROVED');
  }

  /** Rejects a pending request and returns the coins. */
  async reject(id: string, actorId: string, note: string | null, fingerprint: RequestFingerprint) {
    return this.decide(id, actorId, note, fingerprint, 'REJECTED');
  }

  private async decide(
    id: string,
    actorId: string,
    note: string | null,
    fingerprint: RequestFingerprint,
    to: 'APPROVED' | 'REJECTED',
  ) {
    const outcome = await this.prisma.db.$transaction(async (tx) => {
      /**
       * The conditional update IS the guard. Two admins clicking approve on the same
       * row race here; the loser updates zero rows and is told the request has
       * already been decided, rather than posting a second ledger entry.
       */
      const claimed = await tx.$queryRaw<{ id: string; userId: string; cost: number }[]>(Prisma.sql`
        UPDATE "Redemption"
           SET "status" = ${to}::"RedemptionStatus",
               "approverId" = ${actorId}::uuid,
               "decisionNote" = ${note},
               "approvedAt" = CASE WHEN ${to} = 'APPROVED' THEN now() ELSE "approvedAt" END,
               "cancelledAt" = CASE WHEN ${to} = 'REJECTED' THEN now() ELSE "cancelledAt" END,
               "updatedAt" = now()
         WHERE "id" = ${id}::uuid AND "status" = 'REQUESTED'
        RETURNING "id", "userId", "cost"
      `);

      const row = claimed[0];
      if (row === undefined) {
        const current = await tx.redemption.findUnique({
          where: { id },
          select: { status: true },
        });
        if (current === null) throw new AppException('NOT_FOUND', 'No such request');
        throw new AppException(
          'CONFLICT',
          `That request is already ${current.status.toLowerCase()}`,
          { status: current.status },
        );
      }

      if (to === 'REJECTED') await this.releaseHold(tx, row.userId, row.id, row.cost, 'REFUND');
      return row;
    });

    await this.audit.record({
      action: to === 'APPROVED' ? AUDIT_ACTIONS.redemptionApproved : AUDIT_ACTIONS.redemptionRejected,
      entityType: 'Redemption',
      entityId: id,
      actorId,
      after: { status: to, note, cost: outcome.cost, userId: outcome.userId },
      fingerprint,
    });

    return this.prisma.db.redemption.findUniqueOrThrow({ where: { id } });
  }

  /**
   * The requester withdrawing their own request.
   *
   * Only from REQUESTED. Once approved somebody has acted on it — ordered the
   * hoodie, booked the day off — and unwinding that is a conversation, not a button.
   */
  async cancelOwn(id: string, userId: string, fingerprint: RequestFingerprint) {
    const outcome = await this.prisma.db.$transaction(async (tx) => {
      const claimed = await tx.$queryRaw<{ id: string; cost: number; rewardId: string }[]>(Prisma.sql`
        UPDATE "Redemption"
           SET "status" = 'CANCELLED', "cancelledAt" = now(), "updatedAt" = now()
         WHERE "id" = ${id}::uuid AND "userId" = ${userId}::uuid AND "status" = 'REQUESTED'
        RETURNING "id", "cost", "rewardId"
      `);

      const row = claimed[0];
      if (row === undefined) {
        throw new AppException(
          'CONFLICT',
          'That request can no longer be withdrawn — it has already been decided',
        );
      }

      await this.releaseHold(tx, userId, row.id, row.cost, 'REFUND');
      // The item goes back on the shelf.
      await tx.reward.updateMany({
        where: { id: row.rewardId, stock: { not: null } },
        data: { stock: { increment: 1 } },
      });
      return row;
    });

    await this.audit.record({
      action: AUDIT_ACTIONS.redemptionCancelled,
      entityType: 'Redemption',
      entityId: id,
      actorId: userId,
      after: { status: 'CANCELLED', cost: outcome.cost },
      fingerprint,
    });

    return this.prisma.db.redemption.findUniqueOrThrow({ where: { id } });
  }

  /**
   * Marks an approved request as delivered.
   *
   * This is where the coins are finally SPENT — as a zero-delta `REDEEM`, because
   * they already left the wallet at hold. The entry exists so the ledger records the
   * transition; posting the cost again here would charge twice.
   */
  async fulfil(
    id: string,
    actorId: string,
    trackingRef: string | null,
    fingerprint: RequestFingerprint,
  ) {
    await this.prisma.db.$transaction(async (tx) => {
      const claimed = await tx.$queryRaw<{ id: string; userId: string; cost: number }[]>(Prisma.sql`
        UPDATE "Redemption"
           SET "status" = 'FULFILLED', "fulfilledAt" = now(),
               "trackingRef" = ${trackingRef}, "updatedAt" = now()
         WHERE "id" = ${id}::uuid AND "status" = 'APPROVED'
        RETURNING "id", "userId", "cost"
      `);

      const row = claimed[0];
      if (row === undefined) {
        throw new AppException('CONFLICT', 'Only an approved request can be marked as delivered');
      }

      await this.settleHold(tx, row.userId, row.id, row.cost);
    });

    await this.audit.record({
      action: AUDIT_ACTIONS.redemptionFulfilled,
      entityType: 'Redemption',
      entityId: id,
      actorId,
      after: { status: 'FULFILLED', trackingRef },
      fingerprint,
    });

    return this.prisma.db.redemption.findUniqueOrThrow({ where: { id } });
  }

  // ── ledger movements ──────────────────────────────────────────────────────

  /**
   * Returns held coins to the wallet.
   *
   * The ledger's `@@unique([userId, type, refType, refId])` is what makes this safe
   * to reach from three places — reject, cancel and the expiry sweep. A second
   * refund for the same redemption collides in the database rather than paying out
   * twice, which matters most in the case those paths can actually overlap: a
   * voucher expiring at the same moment somebody withdraws it.
   */
  private async releaseHold(
    tx: TransactionClient,
    userId: string,
    redemptionId: string,
    cost: number,
    type: 'REFUND',
  ): Promise<void> {
    const period = await tx.allowancePeriod.findFirst({
      where: { status: 'OPEN' },
      select: { id: true },
    });
    if (period === null) throw new AppException('FEATURE_DISABLED', 'No allowance period is open');

    const [wallet] = await tx.$queryRaw<{ earnedBalance: number }[]>(Prisma.sql`
      SELECT "earnedBalance" FROM "Wallet"
      WHERE "userId" = ${userId}::uuid AND "periodId" = ${period.id}::uuid
      FOR UPDATE
    `);

    await tx.ledgerEntry.create({
      data: {
        userId,
        wallet: 'EARNED',
        type,
        delta: cost,
        balanceAfter: (wallet?.earnedBalance ?? 0) + cost,
        refType: 'Redemption',
        refId: redemptionId,
        periodId: period.id,
        reason: 'Redemption did not go ahead; hold released',
      },
    });

    await tx.wallet.update({
      where: { userId_periodId: { userId, periodId: period.id } },
      data: {
        earnedBalance: { increment: cost },
        heldBalance: { decrement: cost },
        version: { increment: 1 },
      },
    });
  }

  /** Closes a hold as SPENT. Zero delta — the coins left at hold. */
  private async settleHold(
    tx: TransactionClient,
    userId: string,
    redemptionId: string,
    cost: number,
  ): Promise<void> {
    const period = await tx.allowancePeriod.findFirst({
      where: { status: 'OPEN' },
      select: { id: true },
    });

    // The wallet the hold is actually on, addressed by id. Never a filter that can
    // widen to every wallet this person owns — see `heldWalletOf`.
    const wallet = await heldWalletOf(tx, userId, period?.id ?? null);

    const [locked] =
      wallet === null
        ? []
        : await tx.$queryRaw<{ earnedBalance: number }[]>(Prisma.sql`
            SELECT "earnedBalance" FROM "Wallet" WHERE "id" = ${wallet.id}::uuid FOR UPDATE
          `);

    await tx.ledgerEntry.create({
      data: {
        userId,
        wallet: 'EARNED',
        type: 'REDEEM',
        // ZERO. The debit happened at REDEEM_HOLD; this records the transition.
        delta: 0,
        balanceAfter: locked?.earnedBalance ?? 0,
        refType: 'Redemption',
        refId: redemptionId,
        ...(period === null ? {} : { periodId: period.id }),
      },
    });

    if (wallet !== null) {
      await tx.wallet.update({
        where: { id: wallet.id },
        data: { heldBalance: { decrement: cost }, version: { increment: 1 } },
      });
    }
  }
}
