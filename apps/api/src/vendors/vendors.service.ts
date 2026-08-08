/**
 * Vendors (feature 1).
 *
 * The company café is a row in this table rather than a branch in the code. That was
 * already true of the behaviour — `category = CAFE` plus
 * `fulfillmentType = INSTANT_VOUCHER` is what makes a coffee instant and
 * daily-limited — and this service makes the supplier an editable thing too.
 *
 * TWO RULES HOLD THROUGHOUT:
 *
 *  1. **A vendor is never deleted while it supplies anything.** Retiring hides it
 *     from the storefront filter and leaves every reward, redemption and voucher
 *     intact. `Reward.vendorId` is `ON DELETE SET NULL` as a second line of defence,
 *     but reaching it would mean silently orphaning a catalogue.
 *  2. **The `default*` columns are form templates, not policy.** They are copied
 *     onto a reward when it is created and never consulted again. A vendor that
 *     could change how an existing reward is fulfilled would rewrite the terms of
 *     requests already sitting in the approval queue.
 */
import { Injectable, Logger } from '@nestjs/common';

import { Prisma } from '../generated/prisma/client.js';
import { AUDIT_ACTIONS, AuditService } from '../audit/audit.service.js';
import { AppException } from '../common/errors.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { RequestFingerprint } from '../audit/audit.service.js';
import type {
  assignRewardsSchema,
  createVendorSchema,
  updateVendorSchema,
} from '../contracts/vendor.contracts.js';
import type { z } from 'zod';

type CreateVendorInput = z.infer<typeof createVendorSchema>;
type UpdateVendorInput = z.infer<typeof updateVendorSchema>;
type AssignRewardsInput = z.infer<typeof assignRewardsSchema>;

type Defined<T> = { [K in keyof T]?: Exclude<T[K], undefined> };

/** See the note in settings-admin.service.ts — `exactOptionalPropertyTypes`. */
function definedOnly<T extends object>(input: T): Defined<T> {
  return Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) as Defined<T>;
}

@Injectable()
export class VendorsService {
  private readonly logger = new Logger(VendorsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * The storefront's filter list: active vendors that actually have something to sell.
   *
   * A vendor with no visible rewards would be a filter chip that always yields an
   * empty grid — which reads as a broken storefront rather than as an empty supplier.
   */
  async listForStorefront() {
    const vendors = await this.prisma.db.vendor.findMany({
      where: { isActive: true, rewards: { some: { isActive: true } } },
      orderBy: [{ sortOrder: 'asc' }, { slug: 'asc' }],
      select: {
        id: true,
        slug: true,
        name: true,
        description: true,
        logoUrl: true,
        _count: { select: { rewards: { where: { isActive: true } } } },
      },
    });

    return vendors.map((v) => ({
      id: v.id,
      slug: v.slug,
      name: v.name,
      description: v.description,
      logoUrl: v.logoUrl,
      rewardCount: v._count.rewards,
    }));
  }

  /** The admin list: retired vendors included, with full reward counts. */
  async listForAdmin() {
    return this.prisma.db.vendor.findMany({
      orderBy: [{ sortOrder: 'asc' }, { slug: 'asc' }],
      include: {
        _count: { select: { rewards: true } },
      },
    });
  }

  async create(input: CreateVendorInput, actorId: string, fingerprint: RequestFingerprint) {
    const clash = await this.prisma.db.vendor.findUnique({
      where: { slug: input.slug },
      select: { id: true },
    });
    if (clash !== null) {
      throw new AppException('CONFLICT', 'A vendor with that slug already exists');
    }

    const created = await this.prisma.db.vendor.create({
      data: {
        ...input,
        name: input.name,
        // `Prisma.DbNull` writes SQL NULL; a bare null would write the JSON literal
        // `null`, which reads back as present-but-empty.
        description: input.description ?? Prisma.DbNull,
      },
    });

    await this.audit.record({
      action: AUDIT_ACTIONS.vendorChanged,
      entityType: 'Vendor',
      entityId: created.id,
      actorId,
      after: created,
      fingerprint,
    });

    return created;
  }

  async update(
    id: string,
    input: UpdateVendorInput,
    actorId: string,
    fingerprint: RequestFingerprint,
  ) {
    const before = await this.prisma.db.vendor.findUnique({ where: { id } });
    if (before === null) throw new AppException('NOT_FOUND', 'No such vendor');

    const { description, ...rest } = input;
    const after = await this.prisma.db.vendor.update({
      where: { id },
      data: {
        ...definedOnly(rest),
        ...(description === undefined ? {} : { description: description ?? Prisma.DbNull }),
      },
    });

    await this.audit.record({
      action: AUDIT_ACTIONS.vendorChanged,
      entityType: 'Vendor',
      entityId: id,
      actorId,
      before,
      after,
      fingerprint,
    });

    return after;
  }

  /**
   * Retires a vendor, or deletes it if it has never supplied anything.
   *
   * The split is deliberate and the check is inside the same transaction as the
   * delete, so a reward attached between the two cannot be orphaned. A vendor with
   * rewards is always retired rather than deleted: the storefront stops offering it,
   * and every reward, redemption and voucher keeps its supplier on record.
   */
  async retire(
    id: string,
    actorId: string,
    fingerprint: RequestFingerprint,
  ): Promise<{ deleted: boolean }> {
    const before = await this.prisma.db.vendor.findUnique({ where: { id } });
    if (before === null) throw new AppException('NOT_FOUND', 'No such vendor');

    const deleted = await this.prisma.db.$transaction(async (tx) => {
      // FOR UPDATE so a concurrent reward attach queues behind this decision rather
      // than landing between the count and the delete.
      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "Vendor" WHERE "id" = ${id}::uuid FOR UPDATE`);

      const rewardCount = await tx.reward.count({ where: { vendorId: id } });
      if (rewardCount > 0) {
        await tx.vendor.update({ where: { id }, data: { isActive: false } });
        return false;
      }

      await tx.vendor.delete({ where: { id } });
      return true;
    });

    await this.audit.record({
      action: deleted ? AUDIT_ACTIONS.vendorDeleted : AUDIT_ACTIONS.vendorRetired,
      entityType: 'Vendor',
      entityId: id,
      actorId,
      before,
      fingerprint,
    });

    return { deleted };
  }

  /**
   * Moves rewards between suppliers, or detaches them.
   *
   * One statement for the whole batch, so a half-moved catalogue is not a state the
   * database can be left in. The audit entry records the ids rather than the count —
   * "12 rewards moved" is not something you can act on six months later.
   */
  async assignRewards(
    input: AssignRewardsInput,
    actorId: string,
    fingerprint: RequestFingerprint,
  ): Promise<{ moved: number }> {
    if (input.vendorId !== null) {
      const vendor = await this.prisma.db.vendor.findUnique({
        where: { id: input.vendorId },
        select: { id: true },
      });
      if (vendor === null) throw new AppException('NOT_FOUND', 'No such vendor');
    }

    const before = await this.prisma.db.reward.findMany({
      where: { id: { in: input.rewardIds } },
      select: { id: true, slug: true, vendorId: true },
    });
    if (before.length !== input.rewardIds.length) {
      throw new AppException('NOT_FOUND', 'One of those rewards no longer exists');
    }

    const { count } = await this.prisma.db.reward.updateMany({
      where: { id: { in: input.rewardIds } },
      data: { vendorId: input.vendorId },
    });

    await this.audit.record({
      action: AUDIT_ACTIONS.vendorRewardsAssigned,
      entityType: 'Vendor',
      entityId: input.vendorId,
      actorId,
      before: { rewards: before },
      after: { vendorId: input.vendorId, rewardIds: input.rewardIds },
      fingerprint,
    });

    return { moved: count };
  }
}
