import { beforeEach, describe, expect, it } from 'vitest';

import { AuditService } from '../../src/audit/audit.service.js';
import { VendorsService } from '../../src/vendors/vendors.service.js';
import { makeUser, prisma } from '../setup/db.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * Feature 1 — suppliers.
 *
 * The interesting behaviour is all about what happens to a CATALOGUE when a supplier
 * goes away. `Redemption.rewardId` is a required foreign key, so anything that
 * deletes rewards takes redemption history with it — which is why retiring and
 * deleting are different operations here and why the response says which happened.
 */

const fingerprint = { ip: '10.0.0.9', userAgent: 'vitest' };

function makeService(): VendorsService {
  const prismaService = { db: prisma } as unknown as PrismaService;
  return new VendorsService(prismaService, new AuditService(prismaService));
}

const vendorInput = (slug: string) => ({
  slug,
  name: { en: 'Company Café', fa: 'کافهٔ شرکت' },
  description: null,
  logoUrl: null,
  contactEmail: null,
  contactPhone: null,
  isActive: true,
  sortOrder: 0,
  defaultFulfillmentType: null,
  defaultRequiresApproval: null,
  defaultVoucherTtlMinutes: null,
});

async function makeReward(
  slug: string,
  overrides: { vendorId?: string; isActive?: boolean } = {},
): Promise<{ id: string }> {
  return prisma.reward.create({
    data: {
      slug,
      title: { en: slug, fa: slug },
      description: { en: slug, fa: slug },
      cost: 100,
      category: 'PHYSICAL',
      isActive: overrides.isActive ?? true,
      ...(overrides.vendorId === undefined ? {} : { vendorId: overrides.vendorId }),
    },
    select: { id: true },
  });
}

describe('vendor lifecycle', () => {
  let vendors: VendorsService;
  let actor: { id: string };

  beforeEach(async () => {
    vendors = makeService();
    actor = await makeUser();
  });

  it('creates one and audits it', async () => {
    const vendor = await vendors.create(vendorInput('company-cafe'), actor.id, fingerprint);
    expect(vendor.slug).toBe('company-cafe');

    const audit = await prisma.auditLog.findMany({ where: { action: 'admin.vendor.changed' } });
    expect(audit).toHaveLength(1);
    expect(audit[0]?.actorId).toBe(actor.id);
  });

  it('refuses a duplicate slug', async () => {
    await vendors.create(vendorInput('company-cafe'), actor.id, fingerprint);
    await expect(
      vendors.create(vendorInput('company-cafe'), actor.id, fingerprint),
    ).rejects.toThrow(/already exists/i);
  });

  it('DELETES a vendor that has never supplied anything', async () => {
    const vendor = await vendors.create(vendorInput('unused'), actor.id, fingerprint);

    expect(await vendors.retire(vendor.id, actor.id, fingerprint)).toEqual({ deleted: true });
    expect(await prisma.vendor.findUnique({ where: { id: vendor.id } })).toBeNull();
    expect(await prisma.auditLog.count({ where: { action: 'admin.vendor.deleted' } })).toBe(1);
  });

  it('RETIRES a vendor that supplies rewards, and keeps the attribution', async () => {
    const vendor = await vendors.create(vendorInput('supplies-things'), actor.id, fingerprint);
    const reward = await makeReward('hoodie', { vendorId: vendor.id });

    expect(await vendors.retire(vendor.id, actor.id, fingerprint)).toEqual({ deleted: false });

    const after = await prisma.vendor.findUniqueOrThrow({ where: { id: vendor.id } });
    expect(after.isActive).toBe(false);

    // The reward keeps its supplier on record. Losing it would make a past
    // redemption unanswerable: "who did this come from?"
    const rewardAfter = await prisma.reward.findUniqueOrThrow({ where: { id: reward.id } });
    expect(rewardAfter.vendorId).toBe(vendor.id);
    expect(await prisma.auditLog.count({ where: { action: 'admin.vendor.retired' } })).toBe(1);
  });

  it('NEVER TAKES REDEMPTION HISTORY WITH IT', async () => {
    // The failure this whole design exists to prevent. `Redemption.rewardId` is a
    // required FK, so a cascade from Vendor would either fail or destroy the record
    // of what somebody spent their Kudos on.
    const vendor = await vendors.create(vendorInput('supplies-things'), actor.id, fingerprint);
    const reward = await makeReward('hoodie', { vendorId: vendor.id });
    const user = await makeUser();

    const redemption = await prisma.redemption.create({
      data: { userId: user.id, rewardId: reward.id, cost: 100, quarterKey: '2026-Q3' },
      select: { id: true },
    });

    await vendors.retire(vendor.id, actor.id, fingerprint);

    expect(await prisma.redemption.findUnique({ where: { id: redemption.id } })).not.toBeNull();
    expect(await prisma.reward.findUnique({ where: { id: reward.id } })).not.toBeNull();
  });

  it('leaves the reward standing if a vendor is deleted at the database level', async () => {
    // Belt and braces: the service retires rather than deletes, but the FK is
    // ON DELETE SET NULL so even a direct delete orphans the reward rather than
    // destroying it.
    const vendor = await vendors.create(vendorInput('direct-delete'), actor.id, fingerprint);
    const reward = await makeReward('hoodie', { vendorId: vendor.id });

    await prisma.vendor.delete({ where: { id: vendor.id } });

    const after = await prisma.reward.findUniqueOrThrow({ where: { id: reward.id } });
    expect(after.vendorId).toBeNull();
  });
});

describe('the storefront list', () => {
  let vendors: VendorsService;
  let actor: { id: string };

  beforeEach(async () => {
    vendors = makeService();
    actor = await makeUser();
  });

  it('omits a vendor with nothing to sell', async () => {
    // A filter chip that always yields an empty grid reads as a broken storefront.
    await vendors.create(vendorInput('empty-supplier'), actor.id, fingerprint);
    expect(await vendors.listForStorefront()).toEqual([]);
  });

  it('omits a vendor whose only rewards are inactive', async () => {
    const vendor = await vendors.create(vendorInput('all-retired'), actor.id, fingerprint);
    await makeReward('old-hoodie', { vendorId: vendor.id, isActive: false });

    expect(await vendors.listForStorefront()).toEqual([]);
  });

  it('omits a retired vendor even when it still has active rewards', async () => {
    const vendor = await vendors.create(vendorInput('retired'), actor.id, fingerprint);
    await makeReward('hoodie', { vendorId: vendor.id });
    await vendors.retire(vendor.id, actor.id, fingerprint);

    expect(await vendors.listForStorefront()).toEqual([]);
  });

  it('counts only the ACTIVE rewards, which is what the chip promises', async () => {
    const vendor = await vendors.create(vendorInput('mixed'), actor.id, fingerprint);
    await makeReward('hoodie', { vendorId: vendor.id });
    await makeReward('mug', { vendorId: vendor.id });
    await makeReward('discontinued', { vendorId: vendor.id, isActive: false });

    const [listed] = await vendors.listForStorefront();
    expect(listed?.rewardCount).toBe(2);
  });

  it('never returns contact details to the storefront', async () => {
    // This list is loaded by every employee on every visit to the rewards page.
    const vendor = await vendors.create(
      { ...vendorInput('with-contact'), contactEmail: 'supplies@example.invalid' },
      actor.id,
      fingerprint,
    );
    await makeReward('hoodie', { vendorId: vendor.id });

    const [listed] = await vendors.listForStorefront();
    expect(listed).not.toHaveProperty('contactEmail');
    expect(listed).not.toHaveProperty('contactPhone');
  });

  it('the admin list DOES include retired vendors and contact details', async () => {
    const vendor = await vendors.create(
      { ...vendorInput('with-contact'), contactEmail: 'supplies@example.invalid' },
      actor.id,
      fingerprint,
    );
    await makeReward('hoodie', { vendorId: vendor.id });
    await vendors.retire(vendor.id, actor.id, fingerprint);

    const admin = await vendors.listForAdmin();
    expect(admin).toHaveLength(1);
    expect(admin[0]?.isActive).toBe(false);
    expect(admin[0]?.contactEmail).toBe('supplies@example.invalid');
    expect(admin[0]?._count.rewards).toBe(1);
  });
});

describe('re-attributing rewards', () => {
  let vendors: VendorsService;
  let actor: { id: string };

  beforeEach(async () => {
    vendors = makeService();
    actor = await makeUser();
  });

  it('moves a batch in one statement and records the ids, not just a count', async () => {
    const from = await vendors.create(vendorInput('from'), actor.id, fingerprint);
    const to = await vendors.create(vendorInput('to'), actor.id, fingerprint);
    const a = await makeReward('hoodie', { vendorId: from.id });
    const b = await makeReward('mug', { vendorId: from.id });

    expect(
      await vendors.assignRewards({ rewardIds: [a.id, b.id], vendorId: to.id }, actor.id, fingerprint),
    ).toEqual({ moved: 2 });

    const moved = await prisma.reward.findMany({ where: { vendorId: to.id }, select: { id: true } });
    expect(moved.map((r) => r.id).sort()).toEqual([a.id, b.id].sort());

    // "12 rewards moved" is not something you can act on six months later.
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'admin.vendor.rewards_assigned' },
    });
    expect(JSON.stringify(audit.before)).toContain(a.id);
  });

  it('detaches rewards without deleting them', async () => {
    const vendor = await vendors.create(vendorInput('from'), actor.id, fingerprint);
    const reward = await makeReward('hoodie', { vendorId: vendor.id });

    await vendors.assignRewards({ rewardIds: [reward.id], vendorId: null }, actor.id, fingerprint);

    const after = await prisma.reward.findUniqueOrThrow({ where: { id: reward.id } });
    expect(after.vendorId).toBeNull();
  });

  it('moves none of the batch if any reward is unknown', async () => {
    const vendor = await vendors.create(vendorInput('to'), actor.id, fingerprint);
    const real = await makeReward('hoodie');

    await expect(
      vendors.assignRewards(
        { rewardIds: [real.id, '019fd400-0000-7000-8000-0000000000ff'], vendorId: vendor.id },
        actor.id,
        fingerprint,
      ),
    ).rejects.toThrow(/no longer exists/i);

    const after = await prisma.reward.findUniqueOrThrow({ where: { id: real.id } });
    expect(after.vendorId).toBeNull();
  });

  it('refuses to move rewards to a vendor that does not exist', async () => {
    const reward = await makeReward('hoodie');
    await expect(
      vendors.assignRewards(
        { rewardIds: [reward.id], vendorId: '019fd400-0000-7000-8000-0000000000ff' },
        actor.id,
        fingerprint,
      ),
    ).rejects.toThrow(/no such vendor/i);
  });
});

describe('constraints the database enforces', () => {
  it('refuses a vendor whose name is missing a language', async () => {
    // A half-translated supplier renders as a blank filter chip in the other locale.
    await expect(
      prisma.vendor.create({ data: { slug: 'half', name: { en: 'Only English' } } }),
    ).rejects.toThrow();
  });

  it('refuses a name that is present but blank', async () => {
    await expect(
      prisma.vendor.create({ data: { slug: 'blank', name: { en: 'X', fa: '   ' } } }),
    ).rejects.toThrow();
  });

  it('refuses a default voucher lifetime of zero, which would issue dead codes', async () => {
    await expect(
      prisma.vendor.create({
        data: {
          slug: 'zero-ttl',
          name: { en: 'Counter', fa: 'پیشخوان' },
          defaultVoucherTtlMinutes: 0,
        },
      }),
    ).rejects.toThrow();
  });
});
