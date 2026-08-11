import { beforeEach, describe, expect, it } from 'vitest';

import { AuditService } from '../../src/audit/audit.service.js';
import { SettingsService } from '../../src/settings/settings.service.js';
import { SettlementService } from '../../src/settlement/settlement.service.js';
import { VouchersService } from '../../src/redemptions/vouchers.service.js';
import { LedgerBook, makePeriod, makeReward, makeUser, prisma } from '../setup/db.js';
import { issueVoucher } from '../setup/cafe.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * Supplier settlement — the café's side of the money.
 *
 * This is the only path in Kudora that ends with a bank transfer, so the tests are
 * about arithmetic that must not drift and states that must not be re-enterable.
 * Against the real database, because every guarantee being asserted is one
 * Postgres provides: a CHECK that refuses a negative balance, an append-only
 * trigger, a conditional UPDATE deciding a race, and a hold that has to survive
 * two transactions.
 */

const fingerprint = { ip: '10.0.0.9', userAgent: 'vitest' };
const VALID_SHEBA = 'IR820540102680020817909002';

function services() {
  const prismaService = { db: prisma } as unknown as PrismaService;
  const audit = new AuditService(prismaService);
  const settings = new SettingsService(prismaService);
  const settlement = new SettlementService(prismaService, settings, audit);
  return {
    settlement,
    settings,
    vouchers: new VouchersService(prismaService, audit, settlement),
  };
}

async function enablePayouts(rate = 1_000, minimum = 100): Promise<void> {
  for (const [key, value] of [
    ['payout.enabled', true],
    ['payout.tomanPerKudo', rate],
    ['payout.minimumCoins', minimum],
  ] as const) {
    await prisma.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
  }
}

async function makeVendor(over: { bankIban?: string | null } = {}): Promise<{ id: string }> {
  return prisma.vendor.create({
    data: {
      slug: `cafe-${Date.now()}-${Math.random()}`,
      name: { en: 'Company Café', fa: 'کافهٔ شرکت' },
      bankAccountHolder: 'Company Café',
      bankIban: over.bankIban === undefined ? VALID_SHEBA : over.bankIban,
    },
    select: { id: true },
  });
}

/** An employee with enough earned Kudos to buy a coffee. */
async function funded(userId: string, periodId: string): Promise<LedgerBook> {
  const book = new LedgerBook();
  await book.post({ userId, wallet: 'EARNED', type: 'RECEIVE', delta: 500, periodId });
  return book;
}

/** Puts coins in a supplier's wallet without going through a sale. */
async function credit(settlement: SettlementService, vendorId: string, coins: number): Promise<void> {
  const admin = await makeUser({ roles: ['SUPER_ADMIN'] });
  await settlement.adjust(vendorId, coins, 'test opening balance', admin.id, fingerprint);
}

describe('a burn credits the supplier', () => {
  it('CREDITS THE VENDOR WITH WHAT THE EMPLOYEE SPENT, IN THE SAME TRANSACTION', async () => {
    const { vouchers, settlement } = services();
    const vendor = await makeVendor();
    const period = await makePeriod();
    const buyer = await makeUser();
    const operator = await makeUser({ roles: ['CAFE_OPERATOR'] });
    const reward = await makeReward({ cost: 60 });
    await prisma.reward.update({ where: { id: reward.id }, data: { vendorId: vendor.id } });

    const voucher = await issueVoucher({
      userId: buyer.id,
      book: await funded(buyer.id, period.id),
      periodId: period.id,
      rewardId: reward.id,
    });
    await vouchers.burn(voucher.code, operator.id, null, fingerprint);

    const balance = await settlement.balanceOf(vendor.id);
    expect(balance.coinBalance).toBe(60);

    // The ledger row is the record; the balance is only a cache of it.
    const [entry] = await settlement.ledgerFor(vendor.id);
    expect(entry?.type).toBe('SALE');
    expect(entry?.delta).toBe(60);
    expect(entry?.balanceAfter).toBe(60);
    expect(entry?.refType).toBe('Redemption');
  });

  it('CREDITS NOBODY WHEN THE REWARD HAS NO SUPPLIER', async () => {
    const { vouchers } = services();
    const period = await makePeriod();
    const buyer = await makeUser();
    const operator = await makeUser({ roles: ['CAFE_OPERATOR'] });

    // Rewards predate vendors, so an unattributed one must still burn cleanly.
    const voucher = await issueVoucher({
      userId: buyer.id,
      book: await funded(buyer.id, period.id),
      periodId: period.id,
    });
    const result = await vouchers.burn(voucher.code, operator.id, null, fingerprint);

    expect(result.cost).toBeGreaterThan(0);
    expect(await prisma.vendorLedgerEntry.count()).toBe(0);
  });

  it('LEAVES THE SUPPLIER UNCREDITED WHEN THE BURN LOSES THE RACE', async () => {
    const { vouchers, settlement } = services();
    const vendor = await makeVendor();
    const period = await makePeriod();
    const buyer = await makeUser();
    const operator = await makeUser({ roles: ['CAFE_OPERATOR'] });
    const reward = await makeReward({ cost: 60 });
    await prisma.reward.update({ where: { id: reward.id }, data: { vendorId: vendor.id } });

    const voucher = await issueVoucher({
      userId: buyer.id,
      book: await funded(buyer.id, period.id),
      periodId: period.id,
      rewardId: reward.id,
    });
    await vouchers.burn(voucher.code, operator.id, null, fingerprint);
    // Second scan of the same code: it must fail AND leave no second credit behind.
    await expect(vouchers.burn(voucher.code, operator.id, null, fingerprint)).rejects.toThrow();

    expect((await settlement.balanceOf(vendor.id)).coinBalance).toBe(60);
    expect(await prisma.vendorLedgerEntry.count({ where: { vendorId: vendor.id } })).toBe(1);
  });
});

describe('requesting a payout', () => {
  beforeEach(async () => {
    await enablePayouts();
  });

  it('HOLDS THE COINS IMMEDIATELY AND FREEZES THE RATE', async () => {
    const { settlement } = services();
    const vendor = await makeVendor();
    const operator = await makeUser({ roles: ['CAFE_OPERATOR'] });
    await credit(settlement, vendor.id, 5_000);

    const { id } = await settlement.requestPayout(vendor.id, 3_000, operator.id, fingerprint);

    const balance = await settlement.balanceOf(vendor.id);
    // Net of the hold, exactly like an employee wallet after REDEEM_HOLD.
    expect(balance.coinBalance).toBe(2_000);
    expect(balance.heldBalance).toBe(3_000);

    const payout = await prisma.vendorPayout.findUniqueOrThrow({ where: { id } });
    expect(payout.rateTomanPerKudo).toBe(1_000);
    expect(payout.amountToman).toBe(3_000_000);
    // The account is snapshotted, so the record says where the money was to go
    // even after the supplier's details are edited.
    expect(payout.bankIban).toBe(VALID_SHEBA);
  });

  it('DOES NOT RE-PRICE A REQUEST WHEN THE RATE CHANGES', async () => {
    const { settlement, settings } = services();
    const vendor = await makeVendor();
    const operator = await makeUser({ roles: ['CAFE_OPERATOR'] });
    await credit(settlement, vendor.id, 5_000);

    const { id } = await settlement.requestPayout(vendor.id, 1_000, operator.id, fingerprint);
    await enablePayouts(50_000);
    settings.invalidate();

    const payout = await prisma.vendorPayout.findUniqueOrThrow({ where: { id } });
    // The café read 1,000 off its own screen and submitted against it. An admin
    // editing the rate afterwards must not silently rewrite what it is owed.
    expect(payout.rateTomanPerKudo).toBe(1_000);
    expect(payout.amountToman).toBe(1_000_000);
  });

  it('CANNOT PROMISE THE SAME COINS TWICE', async () => {
    const { settlement } = services();
    const vendor = await makeVendor();
    const operator = await makeUser({ roles: ['CAFE_OPERATOR'] });
    await credit(settlement, vendor.id, 5_000);

    await settlement.requestPayout(vendor.id, 4_000, operator.id, fingerprint);
    await expect(
      settlement.requestPayout(vendor.id, 4_000, operator.id, fingerprint),
    ).rejects.toThrow(/more than the available balance/i);
  });

  it('REFUSES WHEN NO BANK ACCOUNT IS ON FILE', async () => {
    const { settlement } = services();
    const vendor = await makeVendor({ bankIban: null });
    const operator = await makeUser({ roles: ['CAFE_OPERATOR'] });
    await credit(settlement, vendor.id, 5_000);

    await expect(
      settlement.requestPayout(vendor.id, 1_000, operator.id, fingerprint),
    ).rejects.toThrow(/bank account/i);
  });

  it('REFUSES WHILE PAYOUTS ARE SWITCHED OFF', async () => {
    const { settlement, settings } = services();
    await prisma.setting.upsert({
      where: { key: 'payout.enabled' },
      create: { key: 'payout.enabled', value: false },
      update: { value: false },
    });
    settings.invalidate();

    const vendor = await makeVendor();
    const operator = await makeUser({ roles: ['CAFE_OPERATOR'] });
    await credit(settlement, vendor.id, 5_000);

    await expect(
      settlement.requestPayout(vendor.id, 1_000, operator.id, fingerprint),
    ).rejects.toThrow(/not switched on/i);
  });
});

describe('deciding a payout', () => {
  beforeEach(async () => {
    await enablePayouts();
  });

  async function pending() {
    const svc = services();
    const vendor = await makeVendor();
    const operator = await makeUser({ roles: ['CAFE_OPERATOR'] });
    const admin = await makeUser({ roles: ['SUPER_ADMIN'] });
    await credit(svc.settlement, vendor.id, 5_000);
    const { id } = await svc.settlement.requestPayout(vendor.id, 2_000, operator.id, fingerprint);
    return { ...svc, vendor, operator, admin, payoutId: id };
  }

  it('APPROVAL MOVES NO MONEY', async () => {
    const { settlement, vendor, admin, payoutId } = await pending();

    await settlement.approve(payoutId, 'Fine', admin.id, fingerprint);

    const balance = await settlement.balanceOf(vendor.id);
    // Approval is a promise, not a transfer: the coins stay held either way.
    expect(balance.coinBalance).toBe(3_000);
    expect(balance.heldBalance).toBe(2_000);
    expect(await prisma.vendorLedgerEntry.count({ where: { type: 'PAYOUT' } })).toBe(0);
  });

  it('PAYMENT SPENDS THE HOLD AND RECORDS THE REFERENCE', async () => {
    const { settlement, vendor, admin, payoutId } = await pending();
    await settlement.approve(payoutId, null, admin.id, fingerprint);

    await settlement.markPaid(payoutId, 'TRX-556677', admin.id, fingerprint);

    const balance = await settlement.balanceOf(vendor.id);
    expect(balance.coinBalance).toBe(3_000);
    expect(balance.heldBalance).toBe(0);

    const payout = await prisma.vendorPayout.findUniqueOrThrow({ where: { id: payoutId } });
    expect(payout.status).toBe('PAID');
    expect(payout.paymentReference).toBe('TRX-556677');

    // Zero delta, like REDEEM: the coins left the balance at hold. This row exists
    // so the transition is on record, not to move anything.
    const entry = await prisma.vendorLedgerEntry.findFirstOrThrow({ where: { type: 'PAYOUT' } });
    expect(entry.delta).toBe(0);
  });

  it('CANNOT BE PAID TWICE', async () => {
    const { settlement, vendor, admin, payoutId } = await pending();
    await settlement.approve(payoutId, null, admin.id, fingerprint);
    await settlement.markPaid(payoutId, 'TRX-1', admin.id, fingerprint);

    // Two administrators on a stale list. The second must lose.
    await expect(settlement.markPaid(payoutId, 'TRX-2', admin.id, fingerprint)).rejects.toThrow(
      /already been settled/i,
    );
    expect((await settlement.balanceOf(vendor.id)).heldBalance).toBe(0);
  });

  it('CANNOT BE PAID WITHOUT BEING APPROVED', async () => {
    const { settlement, admin, payoutId } = await pending();

    await expect(settlement.markPaid(payoutId, 'TRX-9', admin.id, fingerprint)).rejects.toThrow(
      /already been settled/i,
    );
  });

  it('REJECTION RETURNS THE COINS IN FULL', async () => {
    const { settlement, vendor, admin, payoutId } = await pending();

    await settlement.reject(payoutId, 'Invoice missing', admin.id, fingerprint);

    const balance = await settlement.balanceOf(vendor.id);
    expect(balance.coinBalance).toBe(5_000);
    expect(balance.heldBalance).toBe(0);

    const refund = await prisma.vendorLedgerEntry.findFirstOrThrow({
      where: { type: 'PAYOUT_REFUND' },
    });
    expect(refund.delta).toBe(2_000);
  });

  it('CAN BE REJECTED AFTER APPROVAL, BUT NOT AFTER PAYMENT', async () => {
    const { settlement, admin, payoutId } = await pending();
    await settlement.approve(payoutId, null, admin.id, fingerprint);

    // Approved is still reversible — the money has not moved.
    await settlement.reject(payoutId, 'Changed our mind', admin.id, fingerprint);

    const second = await pending();
    await second.settlement.approve(second.payoutId, null, second.admin.id, fingerprint);
    await second.settlement.markPaid(second.payoutId, 'TRX-3', second.admin.id, fingerprint);
    await expect(
      second.settlement.reject(second.payoutId, 'Too late', second.admin.id, fingerprint),
    ).rejects.toThrow(/already been settled/i);
  });

  it('THE CAFÉ CAN WITHDRAW ITS OWN REQUEST, AND ONLY ITS OWN', async () => {
    const { settlement, vendor, operator, payoutId } = await pending();
    const otherVendor = await makeVendor();

    // Scoped by vendor: an operator must not cancel another café's request by
    // guessing an id.
    await expect(
      settlement.cancelPayout(payoutId, otherVendor.id, operator.id, fingerprint),
    ).rejects.toThrow(/already been settled/i);

    await settlement.cancelPayout(payoutId, vendor.id, operator.id, fingerprint);
    expect((await settlement.balanceOf(vendor.id)).coinBalance).toBe(5_000);
  });
});

describe('the settlement ledger is evidence', () => {
  it('CANNOT BE EDITED OR DELETED', async () => {
    const { settlement } = services();
    const vendor = await makeVendor();
    await credit(settlement, vendor.id, 100);
    const entry = await prisma.vendorLedgerEntry.findFirstOrThrow({ where: { vendorId: vendor.id } });

    await expect(
      prisma.vendorLedgerEntry.update({ where: { id: entry.id }, data: { delta: 999_999 } }),
    ).rejects.toThrow(/append-only/i);
    await expect(
      prisma.vendorLedgerEntry.delete({ where: { id: entry.id } }),
    ).rejects.toThrow(/append-only/i);
  });

  it('SURVIVES session_replication_role = replica', async () => {
    const { settlement } = services();
    const vendor = await makeVendor();
    await credit(settlement, vendor.id, 100);
    const entry = await prisma.vendorLedgerEntry.findFirstOrThrow({ where: { vendorId: vendor.id } });

    // The exact bypass that was found against the employee ledger. ENABLE ALWAYS
    // is what closes it, and this is the test that proves it was not forgotten
    // when the second ledger was added.
    await expect(
      prisma.$transaction([
        prisma.$executeRawUnsafe(`SET LOCAL session_replication_role = 'replica'`),
        prisma.$executeRawUnsafe(`UPDATE "VendorLedgerEntry" SET delta = 1 WHERE id = '${entry.id}'`),
      ]),
    ).rejects.toThrow(/append-only/i);
  });

  it('REFUSES TO TAKE A SUPPLIER BELOW ZERO', async () => {
    const { settlement } = services();
    const vendor = await makeVendor();
    const admin = await makeUser({ roles: ['SUPER_ADMIN'] });
    await credit(settlement, vendor.id, 100);

    await expect(
      settlement.adjust(vendor.id, -500, 'over-correction', admin.id, fingerprint),
    ).rejects.toThrow(/below zero/i);
    expect((await settlement.balanceOf(vendor.id)).coinBalance).toBe(100);
  });

  it('BALANCE ALWAYS EQUALS THE SUM OF THE LEDGER', async () => {
    const { settlement } = services();
    await enablePayouts();
    const vendor = await makeVendor();
    const operator = await makeUser({ roles: ['CAFE_OPERATOR'] });
    const admin = await makeUser({ roles: ['SUPER_ADMIN'] });

    await credit(settlement, vendor.id, 1_000);
    const a = await settlement.requestPayout(vendor.id, 400, operator.id, fingerprint);
    await settlement.reject(a.id, 'no', admin.id, fingerprint);
    const b = await settlement.requestPayout(vendor.id, 600, operator.id, fingerprint);
    await settlement.approve(b.id, null, admin.id, fingerprint);
    await settlement.markPaid(b.id, 'TRX-77', admin.id, fingerprint);

    const [sum] = await prisma.$queryRawUnsafe<{ total: bigint }[]>(
      `SELECT COALESCE(sum(delta), 0)::bigint AS total FROM "VendorLedgerEntry" WHERE "vendorId" = '${vendor.id}'`,
    );
    const balance = await settlement.balanceOf(vendor.id);
    // The reconciliation the nightly job does for employees, asserted here for
    // suppliers: a cache that can disagree with its ledger is not a cache.
    expect(Number(sum?.total ?? 0)).toBe(balance.coinBalance);
    expect(balance.coinBalance).toBe(400);
    expect(balance.heldBalance).toBe(0);
  });
});
