import { beforeEach, describe, expect, it } from 'vitest';

import { AuditService } from '../../src/audit/audit.service.js';
import { RewardsService } from '../../src/rewards/rewards.service.js';
import { makeUser, prisma } from '../setup/db.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * Feature 5 — the catalogue.
 *
 * A reward is a promise about what a balance can buy, so the tests are about what
 * must survive an admin editing one: redemption history, the price somebody was
 * quoted, and a stock count two people are correcting at once.
 */

const fingerprint = { ip: '10.0.0.9', userAgent: 'vitest' };

function makeService(): RewardsService {
  const prismaService = { db: prisma } as unknown as PrismaService;
  return new RewardsService(prismaService, new AuditService(prismaService));
}

const rewardInput = (slug: string, over: Record<string, unknown> = {}) => ({
  slug,
  title: { en: 'Kudora Hoodie', fa: 'هودی کودورا' },
  description: { en: 'Warm, and it fits.', fa: 'گرم و اندازه.' },
  imageUrl: null,
  cost: 1_200,
  category: 'PHYSICAL' as const,
  stock: 40,
  lowStockAt: null,
  isActive: true,
  requiresApproval: true,
  fulfillmentType: 'MANUAL' as const,
  dailyLimitPerUser: null,
  voucherTtlMinutes: null,
  visibleToDepartmentIds: [],
  termsText: null,
  etaDays: 14,
  sortOrder: 0,
  vendorId: null,
  ...over,
});

async function makeDepartment(name: string): Promise<{ id: string }> {
  return prisma.department.create({
    data: { slug: `${name}-${Date.now()}-${Math.random()}`, name: { en: name, fa: name } },
    select: { id: true },
  });
}

describe('editing a reward', () => {
  let rewards: RewardsService;
  let actor: { id: string };

  beforeEach(async () => {
    rewards = makeService();
    actor = await makeUser();
  });

  it('creates one and audits it', async () => {
    const reward = await rewards.create(rewardInput('hoodie'), actor.id, fingerprint);
    expect(reward.cost).toBe(1_200);
    expect(await prisma.auditLog.count({ where: { action: 'admin.reward.created' } })).toBe(1);
  });

  it('refuses a duplicate slug', async () => {
    await rewards.create(rewardInput('hoodie'), actor.id, fingerprint);
    await expect(rewards.create(rewardInput('hoodie'), actor.id, fingerprint)).rejects.toThrow(
      /already exists/i,
    );
  });

  it('A PRICE CHANGE DOES NOT RE-PRICE A REQUEST ALREADY IN THE QUEUE', async () => {
    // `Redemption.cost` is snapshotted, which is the whole reason `cost` is safe to
    // expose to an admin form. Without it, raising a price would retroactively
    // overcharge everybody waiting for approval.
    const reward = await rewards.create(rewardInput('hoodie'), actor.id, fingerprint);
    const buyer = await makeUser();

    const redemption = await prisma.redemption.create({
      data: { userId: buyer.id, rewardId: reward.id, cost: reward.cost, quarterKey: '2026-Q3' },
      select: { id: true },
    });

    await rewards.update(reward.id, { cost: 2_000 }, actor.id, fingerprint);

    const after = await prisma.redemption.findUniqueOrThrow({ where: { id: redemption.id } });
    expect(after.cost).toBe(1_200);
  });

  it('records both prices in the audit trail', async () => {
    const reward = await rewards.create(rewardInput('hoodie'), actor.id, fingerprint);
    await rewards.update(reward.id, { cost: 2_000 }, actor.id, fingerprint);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'admin.reward.changed' },
    });
    expect(audit.before).toMatchObject({ cost: 1_200 });
    expect(audit.after).toMatchObject({ cost: 2_000 });
  });

  it('refuses a vendor that does not exist', async () => {
    await expect(
      rewards.create(
        rewardInput('hoodie', { vendorId: '019fd400-0000-7000-8000-0000000000ff' }),
        actor.id,
        fingerprint,
      ),
    ).rejects.toThrow(/no such vendor/i);
  });

  it('REFUSES A DEPARTMENT THAT DOES NOT EXIST, which would hide the reward from everyone', async () => {
    // The silent version of this bug: the restriction list never matches, the reward
    // is invisible, and nothing reports it. The admin sees a saved form.
    await expect(
      rewards.create(
        rewardInput('hoodie', { visibleToDepartmentIds: ['019fd400-0000-7000-8000-0000000000ff'] }),
        actor.id,
        fingerprint,
      ),
    ).rejects.toThrow(/visible to nobody/i);
  });
});

describe('instant vouchers must stay coherent', () => {
  let rewards: RewardsService;
  let actor: { id: string };

  beforeEach(async () => {
    rewards = makeService();
    actor = await makeUser();
  });

  const cafeItem = (over: Record<string, unknown> = {}) =>
    rewardInput('espresso-test', {
      category: 'CAFE',
      fulfillmentType: 'INSTANT_VOUCHER',
      requiresApproval: false,
      voucherTtlMinutes: 15,
      cost: 40,
      stock: null,
      ...over,
    });

  it('accepts a well-formed café item', async () => {
    const reward = await rewards.create(cafeItem(), actor.id, fingerprint);
    expect(reward.fulfillmentType).toBe('INSTANT_VOUCHER');
  });

  it('CATCHES A CONTRADICTION INTRODUCED ONE FIELD AT A TIME', async () => {
    // The case the contract alone cannot see: a PATCH setting only
    // `requiresApproval: true` carries no fulfillment type, so coherence has to be
    // checked against the merged row. A voucher that needs sign-off would issue the
    // code at request time and approve it after the coffee was drunk.
    const reward = await rewards.create(cafeItem(), actor.id, fingerprint);

    await expect(
      rewards.update(reward.id, { requiresApproval: true }, actor.id, fingerprint),
    ).rejects.toThrow(/cannot need approval/i);

    const after = await prisma.reward.findUniqueOrThrow({ where: { id: reward.id } });
    expect(after.requiresApproval).toBe(false);
  });

  it('refuses to strip the lifetime off an instant voucher', async () => {
    // With no TTL a voucher can never expire, and the refund sweep keys off expiry —
    // so the coins would be held forever.
    const reward = await rewards.create(cafeItem(), actor.id, fingerprint);
    await expect(
      rewards.update(reward.id, { voucherTtlMinutes: null }, actor.id, fingerprint),
    ).rejects.toThrow(/never expire or be refunded/i);
  });

  it('allows switching AWAY from instant voucher and approving it in one request', async () => {
    const reward = await rewards.create(cafeItem(), actor.id, fingerprint);
    const after = await rewards.update(
      reward.id,
      { fulfillmentType: 'MANUAL', requiresApproval: true },
      actor.id,
      fingerprint,
    );
    expect(after.requiresApproval).toBe(true);
  });

  it('is enforced by the database too, not only by the service', async () => {
    const reward = await rewards.create(cafeItem(), actor.id, fingerprint);
    await expect(
      prisma.reward.update({ where: { id: reward.id }, data: { requiresApproval: true } }),
    ).rejects.toThrow();
  });
});

describe('stock', () => {
  let rewards: RewardsService;
  let actor: { id: string };

  beforeEach(async () => {
    rewards = makeService();
    actor = await makeUser();
  });

  it('moves by a delta and audits the reason', async () => {
    const reward = await rewards.create(rewardInput('hoodie'), actor.id, fingerprint);
    const after = await rewards.adjustStock(
      reward.id,
      { delta: 10, reason: 'Delivery from the supplier' },
      actor.id,
      fingerprint,
    );
    expect(after.stock).toBe(50);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'admin.reward.stock_adjusted' },
    });
    expect(audit.after).toMatchObject({ stock: 50, delta: 10 });
  });

  it('TWO CORRECTIONS BOTH LAND — deltas commute, assignments do not', async () => {
    // The lost-update this design avoids: two admins each looking at a screen that
    // said 40 and each removing 5. With "set stock to 35" one of them vanishes.
    const reward = await rewards.create(rewardInput('hoodie'), actor.id, fingerprint);

    await rewards.adjustStock(reward.id, { delta: -5, reason: 'Damaged in transit' }, actor.id, fingerprint);
    await rewards.adjustStock(reward.id, { delta: -5, reason: 'Second damaged box' }, actor.id, fingerprint);

    const after = await prisma.reward.findUniqueOrThrow({ where: { id: reward.id } });
    expect(after.stock).toBe(30);
  });

  it('refuses to go below zero, and says how many are left', async () => {
    const reward = await rewards.create(rewardInput('hoodie', { stock: 3 }), actor.id, fingerprint);
    await expect(
      rewards.adjustStock(reward.id, { delta: -4, reason: 'Write-off' }, actor.id, fingerprint),
    ).rejects.toThrow(/there are 3 left/i);
  });

  it('refuses on a reward with unlimited stock rather than inventing a number', async () => {
    const reward = await rewards.create(rewardInput('day-off', { stock: null }), actor.id, fingerprint);
    await expect(
      rewards.adjustStock(reward.id, { delta: 5, reason: 'Nonsense' }, actor.id, fingerprint),
    ).rejects.toThrow(/unlimited stock/i);
  });

  it('the database refuses a negative stock even by direct write', async () => {
    const reward = await rewards.create(rewardInput('hoodie'), actor.id, fingerprint);
    await expect(
      prisma.reward.update({ where: { id: reward.id }, data: { stock: -1 } }),
    ).rejects.toThrow();
  });
});

describe('retiring, and what survives it', () => {
  let rewards: RewardsService;
  let actor: { id: string };

  beforeEach(async () => {
    rewards = makeService();
    actor = await makeUser();
  });

  it('NEVER DELETES — redemption history depends on the row', async () => {
    const reward = await rewards.create(rewardInput('hoodie'), actor.id, fingerprint);
    const buyer = await makeUser();
    const redemption = await prisma.redemption.create({
      data: { userId: buyer.id, rewardId: reward.id, cost: 1_200, quarterKey: '2026-Q3' },
      select: { id: true },
    });

    const retired = await rewards.retire(reward.id, actor.id, fingerprint);

    expect(retired.isActive).toBe(false);
    expect(await prisma.reward.findUnique({ where: { id: reward.id } })).not.toBeNull();
    expect(await prisma.redemption.findUnique({ where: { id: redemption.id } })).not.toBeNull();
  });

  it('retires an unused reward too, rather than deleting it', async () => {
    // "It has no redemptions yet" is a race, not a fact — and a wishlist entry
    // points at it as well.
    const reward = await rewards.create(rewardInput('hoodie'), actor.id, fingerprint);
    await rewards.retire(reward.id, actor.id, fingerprint);
    expect(await prisma.reward.findUnique({ where: { id: reward.id } })).not.toBeNull();
  });

  it('is idempotent and does not write a second audit row', async () => {
    const reward = await rewards.create(rewardInput('hoodie'), actor.id, fingerprint);
    await rewards.retire(reward.id, actor.id, fingerprint);
    await rewards.retire(reward.id, actor.id, fingerprint);
    expect(await prisma.auditLog.count({ where: { action: 'admin.reward.retired' } })).toBe(1);
  });
});

describe('what the storefront shows', () => {
  let rewards: RewardsService;
  let actor: { id: string };
  let engineering: { id: string };
  let sales: { id: string };

  beforeEach(async () => {
    rewards = makeService();
    actor = await makeUser();
    engineering = await makeDepartment('Engineering');
    sales = await makeDepartment('Sales');
  });

  it('omits a retired reward', async () => {
    const reward = await rewards.create(rewardInput('hoodie'), actor.id, fingerprint);
    await rewards.retire(reward.id, actor.id, fingerprint);

    expect(await rewards.listForStorefront({ departmentId: null })).toEqual([]);
  });

  it('shows an unrestricted reward to everybody, including people with no department', async () => {
    // 42% of the live directory has no department, so this is the common case.
    await rewards.create(rewardInput('hoodie'), actor.id, fingerprint);

    expect(await rewards.listForStorefront({ departmentId: null })).toHaveLength(1);
    expect(await rewards.listForStorefront({ departmentId: engineering.id })).toHaveLength(1);
  });

  it('HIDES A RESTRICTED REWARD FROM EVERYONE OUTSIDE THE LIST', async () => {
    await rewards.create(
      rewardInput('eng-conference', { visibleToDepartmentIds: [engineering.id] }),
      actor.id,
      fingerprint,
    );

    expect(await rewards.listForStorefront({ departmentId: engineering.id })).toHaveLength(1);
    expect(await rewards.listForStorefront({ departmentId: sales.id })).toEqual([]);
    // Not shown as locked — an item you cannot have is noise, not a nudge.
    expect(await rewards.listForStorefront({ departmentId: null })).toEqual([]);
  });

  it('never leaks the restriction list or the low-stock threshold to a shopper', async () => {
    // `visibleToDepartmentIds` tells a reader which teams get perks they do not, and
    // `lowStockAt` is an operational threshold. Neither is a shopper's business.
    await rewards.create(
      rewardInput('hoodie', { lowStockAt: 5, visibleToDepartmentIds: [engineering.id] }),
      actor.id,
      fingerprint,
    );

    const [listed] = await rewards.listForStorefront({ departmentId: engineering.id });
    expect(listed).not.toHaveProperty('visibleToDepartmentIds');
    expect(listed).not.toHaveProperty('lowStockAt');
    expect(listed).toHaveProperty('cost');
  });

  it('the admin list includes retired rewards, the vendor and the redemption count', async () => {
    const vendor = await prisma.vendor.create({
      data: { slug: `supplier-${Date.now()}`, name: { en: 'Supplier', fa: 'تأمین‌کننده' } },
      select: { id: true },
    });
    const reward = await rewards.create(
      rewardInput('hoodie', { vendorId: vendor.id }),
      actor.id,
      fingerprint,
    );
    const buyer = await makeUser();
    await prisma.redemption.create({
      data: { userId: buyer.id, rewardId: reward.id, cost: 1_200, quarterKey: '2026-Q3' },
    });
    await rewards.retire(reward.id, actor.id, fingerprint);

    const admin = await rewards.listForAdmin();
    expect(admin).toHaveLength(1);
    expect(admin[0]?.isActive).toBe(false);
    expect(admin[0]?.vendor?.id).toBe(vendor.id);
    expect(admin[0]?._count.redemptions).toBe(1);
  });
});

describe('constraints the database enforces on a reward', () => {
  it('refuses a cost of zero — it would be redeemable without limit', async () => {
    await expect(
      prisma.reward.create({
        data: {
          slug: `free-${Date.now()}`,
          title: { en: 'Free', fa: 'رایگان' },
          description: { en: 'x', fa: 'x' },
          cost: 0,
          category: 'PHYSICAL',
        },
      }),
    ).rejects.toThrow();
  });

  it('refuses a title missing a language', async () => {
    await expect(
      prisma.reward.create({
        data: {
          slug: `half-${Date.now()}`,
          title: { en: 'Only English' },
          description: { en: 'x', fa: 'x' },
          cost: 100,
          category: 'PHYSICAL',
        },
      }),
    ).rejects.toThrow();
  });

  it('refuses a daily limit of zero, which reads both ways', async () => {
    await expect(
      prisma.reward.create({
        data: {
          slug: `never-${Date.now()}`,
          title: { en: 'Never', fa: 'هرگز' },
          description: { en: 'x', fa: 'x' },
          cost: 100,
          category: 'CAFE',
          dailyLimitPerUser: 0,
        },
      }),
    ).rejects.toThrow();
  });
});
