/**
 * The rewards catalogue (feature 5).
 *
 * FOUR RULES, all of which exist because a reward is a promise about what a balance
 * can buy and people plan around it:
 *
 *  1. **Nothing is ever deleted.** `Redemption.rewardId` is a required foreign key,
 *     so removing a reward would take with it the record of what somebody spent
 *     their Kudos on. Retiring hides it from the storefront and leaves every
 *     redemption, voucher and wishlist entry intact.
 *  2. **Price changes are not retroactive.** `Redemption.cost` is snapshotted at
 *     request time, so raising a price never re-prices a request already in the
 *     queue and lowering one never owes a refund. That is what makes `cost`
 *     safe to expose to an admin form at all.
 *  3. **Stock moves by delta, never by assignment.** Two admins looking at the same
 *     screen and each typing "12" must not silently discard one of the two
 *     corrections.
 *  4. **Coherence is checked against the merged row.** A PATCH that sets only
 *     `requiresApproval` does not carry the reward's `fulfillmentType`, so the
 *     contract cannot see the contradiction it creates. This service can.
 */
import { Injectable, Logger } from '@nestjs/common';

import { Prisma } from '../generated/prisma/client.js';
import { AUDIT_ACTIONS, AuditService } from '../audit/audit.service.js';
import { AppException } from '../common/errors.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { RequestFingerprint } from '../audit/audit.service.js';
import type {
  adjustStockSchema,
  createRewardSchema,
  updateRewardSchema,
} from '../contracts/reward.contracts.js';
import type { z } from 'zod';

type CreateRewardInput = z.infer<typeof createRewardSchema>;
type UpdateRewardInput = z.infer<typeof updateRewardSchema>;
type AdjustStockInput = z.infer<typeof adjustStockSchema>;

type Defined<T> = { [K in keyof T]?: Exclude<T[K], undefined> };

/** See settings-admin.service.ts — `exactOptionalPropertyTypes` distinguishes
 *  an absent key from one explicitly set to undefined, and Prisma does too. */
function definedOnly<T extends object>(input: T): Defined<T> {
  return Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) as Defined<T>;
}

/** The columns a shopper may see. Deliberately narrower than the row. */
const STOREFRONT_FIELDS = {
  id: true,
  slug: true,
  title: true,
  description: true,
  imageUrl: true,
  cost: true,
  category: true,
  stock: true,
  isActive: true,
  requiresApproval: true,
  fulfillmentType: true,
  dailyLimitPerUser: true,
  voucherTtlMinutes: true,
  termsText: true,
  etaDays: true,
  sortOrder: true,
  vendorId: true,
} as const;

@Injectable()
export class RewardsService {
  private readonly logger = new Logger(RewardsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * What one person may see in the store.
   *
   * `visibleToDepartmentIds` is a RESTRICTION list, and empty means everybody — the
   * opposite of how an empty array usually reads, which is exactly why it is
   * resolved here in one place rather than in each caller. `lowStockAt` is withheld:
   * it is an operational threshold, not a shopper's business.
   */
  async listForStorefront(viewer: { departmentId: string | null }) {
    const rewards = await this.prisma.db.reward.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { cost: 'asc' }],
      select: { ...STOREFRONT_FIELDS, visibleToDepartmentIds: true },
    });

    return rewards
      .filter(
        (r) =>
          r.visibleToDepartmentIds.length === 0 ||
          (viewer.departmentId !== null && r.visibleToDepartmentIds.includes(viewer.departmentId)),
      )
      .map(({ visibleToDepartmentIds: _restriction, ...rest }) => rest);
  }

  /** The admin list: retired rewards included, with redemption counts. */
  async listForAdmin() {
    return this.prisma.db.reward.findMany({
      orderBy: [{ sortOrder: 'asc' }, { slug: 'asc' }],
      include: {
        vendor: { select: { id: true, slug: true, name: true, isActive: true } },
        _count: { select: { redemptions: true } },
      },
    });
  }

  async create(input: CreateRewardInput, actorId: string, fingerprint: RequestFingerprint) {
    const clash = await this.prisma.db.reward.findUnique({
      where: { slug: input.slug },
      select: { id: true },
    });
    if (clash !== null) throw new AppException('CONFLICT', 'A reward with that slug already exists');

    if (input.vendorId !== null) {
      const vendor = await this.prisma.db.vendor.findUnique({
        where: { id: input.vendorId },
        select: { id: true },
      });
      if (vendor === null) throw new AppException('NOT_FOUND', 'No such vendor');
    }

    await this.assertDepartmentsExist(input.visibleToDepartmentIds);

    const created = await this.prisma.db.reward.create({
      data: {
        ...input,
        title: input.title,
        description: input.description,
        termsText: input.termsText ?? Prisma.DbNull,
      },
    });

    await this.audit.record({
      action: AUDIT_ACTIONS.rewardCreated,
      entityType: 'Reward',
      entityId: created.id,
      actorId,
      after: created,
      fingerprint,
    });

    return created;
  }

  async update(
    id: string,
    input: UpdateRewardInput,
    actorId: string,
    fingerprint: RequestFingerprint,
  ) {
    const before = await this.prisma.db.reward.findUnique({ where: { id } });
    if (before === null) throw new AppException('NOT_FOUND', 'No such reward');

    if (input.vendorId !== undefined && input.vendorId !== null) {
      const vendor = await this.prisma.db.vendor.findUnique({
        where: { id: input.vendorId },
        select: { id: true },
      });
      if (vendor === null) throw new AppException('NOT_FOUND', 'No such vendor');
    }
    if (input.visibleToDepartmentIds !== undefined) {
      await this.assertDepartmentsExist(input.visibleToDepartmentIds);
    }

    // Coherence against the MERGED row, which is the only place it can be checked:
    // a PATCH setting `requiresApproval: true` alone carries no fulfillment type.
    const merged = {
      fulfillmentType: input.fulfillmentType ?? before.fulfillmentType,
      requiresApproval: input.requiresApproval ?? before.requiresApproval,
      voucherTtlMinutes:
        input.voucherTtlMinutes === undefined ? before.voucherTtlMinutes : input.voucherTtlMinutes,
    };
    if (merged.fulfillmentType === 'INSTANT_VOUCHER') {
      if (merged.requiresApproval) {
        throw new AppException(
          'VALIDATION_FAILED',
          'An instant voucher cannot need approval — the code is issued straight away',
        );
      }
      if (merged.voucherTtlMinutes === null) {
        throw new AppException(
          'VALIDATION_FAILED',
          'An instant voucher needs a lifetime, or it can never expire or be refunded',
        );
      }
    }

    const { termsText, ...rest } = input;
    const after = await this.prisma.db.reward.update({
      where: { id },
      data: {
        ...definedOnly(rest),
        ...(termsText === undefined ? {} : { termsText: termsText ?? Prisma.DbNull }),
      },
    });

    if (input.cost !== undefined && input.cost !== before.cost) {
      // Loud because it is the change most likely to be blamed for a balance
      // somebody did not expect — even though open requests keep their snapshot.
      this.logger.warn(
        { actorId, rewardId: id, from: before.cost, to: input.cost },
        'Reward price changed; requests already in the queue keep the cost they were made at',
      );
    }

    await this.audit.record({
      action: AUDIT_ACTIONS.rewardChanged,
      entityType: 'Reward',
      entityId: id,
      actorId,
      before,
      after,
      fingerprint,
    });

    return after;
  }

  /**
   * Adjusts stock by a delta, inside a transaction with the row locked.
   *
   * The lock is not ceremony: `stock` is decremented by the redemption path too, so
   * a read-modify-write here would race a purchase and either lose the admin's
   * correction or oversell. `decrement` is applied by the database, and the CHECK
   * constraint refuses to take it below zero rather than trusting this code.
   */
  async adjustStock(
    id: string,
    input: AdjustStockInput,
    actorId: string,
    fingerprint: RequestFingerprint,
  ) {
    const result = await this.prisma.db.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "Reward" WHERE "id" = ${id}::uuid FOR UPDATE`);

      const before = await tx.reward.findUnique({
        where: { id },
        select: { id: true, slug: true, stock: true },
      });
      if (before === null) throw new AppException('NOT_FOUND', 'No such reward');
      if (before.stock === null) {
        throw new AppException(
          'VALIDATION_FAILED',
          'That reward has unlimited stock. Set a number first if you want to track it.',
        );
      }
      if (before.stock + input.delta < 0) {
        throw new AppException(
          'VALIDATION_FAILED',
          `That would take stock below zero — there are ${before.stock} left`,
          { available: before.stock },
        );
      }

      const after = await tx.reward.update({
        where: { id },
        data: { stock: { increment: input.delta } },
        select: { id: true, slug: true, stock: true },
      });
      return { before, after };
    });

    await this.audit.record({
      action: AUDIT_ACTIONS.rewardStockAdjusted,
      entityType: 'Reward',
      entityId: id,
      actorId,
      before: { stock: result.before.stock },
      after: { stock: result.after.stock, delta: input.delta, reason: input.reason },
      fingerprint,
    });

    return result.after;
  }

  /**
   * Retires a reward. There is no delete.
   *
   * Unlike a vendor, a reward is never removed even when unused: `WishlistItem` and
   * `Redemption` both point at it, and "it has no redemptions yet" is a race, not a
   * fact. Retiring is complete — it leaves the storefront, and the only cost is a
   * row nobody sees.
   */
  async retire(id: string, actorId: string, fingerprint: RequestFingerprint) {
    const before = await this.prisma.db.reward.findUnique({ where: { id } });
    if (before === null) throw new AppException('NOT_FOUND', 'No such reward');
    if (!before.isActive) return before;

    const after = await this.prisma.db.reward.update({
      where: { id },
      data: { isActive: false },
    });

    await this.audit.record({
      action: AUDIT_ACTIONS.rewardRetired,
      entityType: 'Reward',
      entityId: id,
      actorId,
      before,
      after,
      fingerprint,
    });

    return after;
  }

  /**
   * A department id that does not exist would silently make a reward invisible to
   * everybody — the restriction list would never match, and nothing would report it.
   */
  private async assertDepartmentsExist(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;

    const found = await this.prisma.db.department.count({ where: { id: { in: [...ids] } } });
    if (found !== new Set(ids).size) {
      throw new AppException(
        'VALIDATION_FAILED',
        'One of those departments does not exist — the reward would be visible to nobody',
      );
    }
  }
}
