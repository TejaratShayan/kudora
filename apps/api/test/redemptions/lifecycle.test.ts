import { beforeEach, describe, expect, it } from 'vitest';

import { AuditService } from '../../src/audit/audit.service.js';
import { RedemptionsService } from '../../src/redemptions/redemptions.service.js';
import { SettingsService } from '../../src/settings/settings.service.js';
import { SettlementService } from '../../src/settlement/settlement.service.js';
import { VouchersService } from '../../src/redemptions/vouchers.service.js';
import { makePeriod, makeUser, prisma } from '../setup/db.js';
import type { AppConfigService } from '../../src/config/config.service.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * Feature 6 — the redemption lifecycle.
 *
 * The same coins change hands three times here: held at request, spent at
 * fulfilment, returned on rejection or expiry. So almost every test below ends by
 * asserting the same thing in a different way — that the ledger still sums to the
 * wallet, and that no path pays out twice.
 */

const fingerprint = { ip: '10.0.0.9', userAgent: 'vitest' };

/** A catch callback receives `unknown`; this is the narrowing, stated once. */
const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
const TZ = 'Asia/Tehran';

interface Harness {
  redemptions: RedemptionsService;
  vouchers: VouchersService;
}

function makeServices(): Harness {
  const prismaService = { db: prisma } as unknown as PrismaService;
  const audit = new AuditService(prismaService);
  const config = { company: { timezone: TZ } } as unknown as AppConfigService;
  return {
    redemptions: new RedemptionsService(
      prismaService,
      new SettingsService(prismaService),
      audit,
      config,
    ),
    vouchers: new VouchersService(
      prismaService,
      audit,
      new SettlementService(prismaService, new SettingsService(prismaService), audit),
    ),
  };
}

async function makeRewardRow(over: Record<string, unknown> = {}): Promise<{ id: string; cost: number }> {
  return prisma.reward.create({
    data: {
      slug: `reward-${Date.now()}-${Math.random()}`,
      title: { en: 'Hoodie', fa: 'هودی' },
      description: { en: 'Warm.', fa: 'گرم.' },
      cost: 100,
      category: 'PHYSICAL',
      requiresApproval: true,
      ...over,
    },
    select: { id: true, cost: true },
  });
}

/** Balance derived from the ledger, never from the wallet — that is the point. */
async function ledgerBalance(userId: string): Promise<number> {
  const agg = await prisma.ledgerEntry.aggregate({
    where: { userId, wallet: 'EARNED' },
    _sum: { delta: true },
  });
  return agg._sum.delta ?? 0;
}

async function walletOf(userId: string, periodId: string) {
  return prisma.wallet.findUniqueOrThrow({ where: { userId_periodId: { userId, periodId } } });
}

describe('requesting a reward', () => {
  let h: Harness;
  let user: { id: string };
  let periodId: string;

  beforeEach(async () => {
    h = makeServices();
    user = await makeUser();
    periodId = (await makePeriod({ status: 'OPEN' })).id;

    await prisma.wallet.create({
      data: { userId: user.id, periodId, earnedBalance: 500, lifetimeEarned: 500 },
    });
    await prisma.ledgerEntry.create({
      data: {
        userId: user.id,
        wallet: 'EARNED',
        type: 'RECEIVE',
        delta: 500,
        balanceAfter: 500,
        refType: 'Recognition',
        refId: '019fd400-0000-7000-8000-0000000000f1',
        periodId,
      },
    });
  });

  it('HOLDS THE COINS IMMEDIATELY, not at approval', async () => {
    // Without this, one balance backs ten pending requests and all ten approve.
    const reward = await makeRewardRow({ cost: 100 });
    const result = await h.redemptions.request(user.id, { rewardId: reward.id });

    expect(result.status).toBe('REQUESTED');
    expect(result.remainingBalance).toBe(400);

    const wallet = await walletOf(user.id, periodId);
    expect(wallet.earnedBalance).toBe(400);
    expect(wallet.heldBalance).toBe(100);
    expect(await ledgerBalance(user.id)).toBe(400);
  });

  it('refuses a request the balance cannot cover, and says by how much', async () => {
    const reward = await makeRewardRow({ cost: 900 });
    await expect(h.redemptions.request(user.id, { rewardId: reward.id })).rejects.toThrow(
      /costs 900ᵏ but you have 500ᵏ/,
    );
    expect(await ledgerBalance(user.id)).toBe(500);
  });

  it('CANNOT SPEND THE SAME COINS ON TWO REQUESTS', async () => {
    // The hold is what makes this impossible: the second request sees 100 left.
    const reward = await makeRewardRow({ cost: 400 });
    await h.redemptions.request(user.id, { rewardId: reward.id });

    await expect(h.redemptions.request(user.id, { rewardId: reward.id })).rejects.toThrow(
      /you have 100ᵏ/,
    );
    expect(await ledgerBalance(user.id)).toBe(100);
  });

  it('goes straight to APPROVED when the reward needs no sign-off', async () => {
    const reward = await makeRewardRow({ cost: 100, requiresApproval: false });
    const result = await h.redemptions.request(user.id, { rewardId: reward.id });
    expect(result.status).toBe('APPROVED');
  });

  it('issues a voucher for an instant item, and only for that', async () => {
    const instant = await makeRewardRow({
      cost: 40,
      category: 'CAFE',
      fulfillmentType: 'INSTANT_VOUCHER',
      requiresApproval: false,
      voucherTtlMinutes: 15,
    });
    const plain = await makeRewardRow({ cost: 100 });

    expect((await h.redemptions.request(user.id, { rewardId: instant.id })).voucher).not.toBeNull();
    expect((await h.redemptions.request(user.id, { rewardId: plain.id })).voucher).toBeNull();
  });

  it('decrements stock, and refuses when there is none', async () => {
    const reward = await makeRewardRow({ cost: 100, stock: 1 });
    await h.redemptions.request(user.id, { rewardId: reward.id });

    expect((await prisma.reward.findUniqueOrThrow({ where: { id: reward.id } })).stock).toBe(0);
    await expect(h.redemptions.request(user.id, { rewardId: reward.id })).rejects.toThrow(
      /out of stock/i,
    );
  });

  it('ENFORCES THE DAILY LIMIT — the race the wallet lock closes', async () => {
    const coffee = await makeRewardRow({
      cost: 40,
      category: 'CAFE',
      fulfillmentType: 'INSTANT_VOUCHER',
      requiresApproval: false,
      voucherTtlMinutes: 15,
      dailyLimitPerUser: 2,
    });

    await h.redemptions.request(user.id, { rewardId: coffee.id });
    await h.redemptions.request(user.id, { rewardId: coffee.id });
    await expect(h.redemptions.request(user.id, { rewardId: coffee.id })).rejects.toThrow(
      /limit is 2/i,
    );
  });

  it('a cancelled request does not consume the daily allowance', async () => {
    // NOT an instant voucher: one of those cannot require approval — the coherence
    // constraint refuses it — so it could never sit in REQUESTED long enough to be
    // withdrawn. A limited item that does need sign-off is the honest fixture.
    const limited = await makeRewardRow({
      cost: 40,
      requiresApproval: true,
      dailyLimitPerUser: 1,
    });

    const first = await h.redemptions.request(user.id, { rewardId: limited.id });
    await h.redemptions.cancelOwn(first.redemptionId, user.id, fingerprint);

    // You changed your mind; you did not have one.
    await expect(h.redemptions.request(user.id, { rewardId: limited.id })).resolves.toBeTruthy();
  });

  it('hides a department-restricted reward from a direct request, not only from the store', async () => {
    const department = await prisma.department.create({
      data: { slug: `eng-${Date.now()}`, name: { en: 'Engineering', fa: 'مهندسی' } },
      select: { id: true },
    });
    const reward = await makeRewardRow({ cost: 100, visibleToDepartmentIds: [department.id] });

    await expect(h.redemptions.request(user.id, { rewardId: reward.id })).rejects.toThrow(
      /not available/i,
    );
  });

  it('REPLAYS A RETRIED TAP INSTEAD OF CHARGING TWICE, and returns the same code', async () => {
    // A second code would be indistinguishable from a double charge to the person
    // holding the phone at the counter.
    const coffee = await makeRewardRow({
      cost: 40,
      category: 'CAFE',
      fulfillmentType: 'INSTANT_VOUCHER',
      requiresApproval: false,
      voucherTtlMinutes: 15,
    });

    const first = await h.redemptions.request(user.id, { rewardId: coffee.id }, 'tap-1');
    const replay = await h.redemptions.request(user.id, { rewardId: coffee.id }, 'tap-1');

    expect(replay.redemptionId).toBe(first.redemptionId);
    expect(replay.voucher?.code).toBe(first.voucher?.code);
    expect(await prisma.redemption.count()).toBe(1);
    expect(await ledgerBalance(user.id)).toBe(460);
  });
});

describe('deciding a request', () => {
  let h: Harness;
  let user: { id: string };
  let admin: { id: string };
  let periodId: string;
  let redemptionId: string;

  beforeEach(async () => {
    h = makeServices();
    user = await makeUser();
    admin = await makeUser();
    periodId = (await makePeriod({ status: 'OPEN' })).id;

    await prisma.wallet.create({
      data: { userId: user.id, periodId, earnedBalance: 500, lifetimeEarned: 500 },
    });
    await prisma.ledgerEntry.create({
      data: {
        userId: user.id,
        wallet: 'EARNED',
        type: 'RECEIVE',
        delta: 500,
        balanceAfter: 500,
        refType: 'Recognition',
        refId: '019fd400-0000-7000-8000-0000000000f1',
        periodId,
      },
    });

    const reward = await makeRewardRow({ cost: 100 });
    redemptionId = (await h.redemptions.request(user.id, { rewardId: reward.id })).redemptionId;
  });

  it('approving moves NO coins — they left at hold', async () => {
    const before = await ledgerBalance(user.id);
    await h.redemptions.approve(redemptionId, admin.id, 'Fine by me', fingerprint);

    expect(await ledgerBalance(user.id)).toBe(before);
    const wallet = await walletOf(user.id, periodId);
    expect(wallet.earnedBalance).toBe(400);
    expect(wallet.heldBalance).toBe(100);
  });

  it('rejecting RETURNS the coins and clears the hold', async () => {
    await h.redemptions.reject(redemptionId, admin.id, 'Out of budget this quarter', fingerprint);

    expect(await ledgerBalance(user.id)).toBe(500);
    const wallet = await walletOf(user.id, periodId);
    expect(wallet.earnedBalance).toBe(500);
    expect(wallet.heldBalance).toBe(0);
  });

  it('TWO ADMINS DECIDING AT ONCE — exactly one wins', async () => {
    // The conditional UPDATE is the guard. The loser is told it is already decided
    // rather than posting a second REFUND.
    const other = await makeUser();

    await h.redemptions.approve(redemptionId, admin.id, null, fingerprint);
    await expect(
      h.redemptions.reject(redemptionId, other.id, 'Changed my mind', fingerprint),
    ).rejects.toThrow(/already approved/i);

    expect(await ledgerBalance(user.id)).toBe(400);
  });

  it('CANNOT REFUND TWICE, even if the guard were bypassed', async () => {
    // The ledger's unique index on (userId, type, refType, refId) is the backstop
    // under the state machine. Reject then cancel would otherwise pay out twice.
    await h.redemptions.reject(redemptionId, admin.id, 'No budget', fingerprint);

    await expect(
      h.redemptions.cancelOwn(redemptionId, user.id, fingerprint),
    ).rejects.toThrow(/no longer be withdrawn/i);
    expect(await ledgerBalance(user.id)).toBe(500);

    const refunds = await prisma.ledgerEntry.count({
      where: { refId: redemptionId, type: 'REFUND' },
    });
    expect(refunds).toBe(1);
  });

  it('fulfilling settles the hold as a ZERO-delta REDEEM', async () => {
    await h.redemptions.approve(redemptionId, admin.id, null, fingerprint);
    await h.redemptions.fulfil(redemptionId, admin.id, 'DHL-12345', fingerprint);

    const redeem = await prisma.ledgerEntry.findFirstOrThrow({
      where: { refId: redemptionId, type: 'REDEEM' },
    });
    // Posting the cost again here would charge twice — the coins left at hold.
    expect(redeem.delta).toBe(0);
    expect(await ledgerBalance(user.id)).toBe(400);

    const wallet = await walletOf(user.id, periodId);
    expect(wallet.heldBalance).toBe(0);
  });

  it('refuses to fulfil something that was never approved', async () => {
    await expect(h.redemptions.fulfil(redemptionId, admin.id, null, fingerprint)).rejects.toThrow(
      /only an approved request/i,
    );
  });

  it('the requester can withdraw while it is still waiting, and gets the coins back', async () => {
    await h.redemptions.cancelOwn(redemptionId, user.id, fingerprint);
    expect(await ledgerBalance(user.id)).toBe(500);
  });

  it('one person cannot withdraw another person’s request', async () => {
    const stranger = await makeUser();
    await expect(
      h.redemptions.cancelOwn(redemptionId, stranger.id, fingerprint),
    ).rejects.toThrow();
    expect(await ledgerBalance(user.id)).toBe(400);
  });

  it('records who decided, and why', async () => {
    await h.redemptions.reject(redemptionId, admin.id, 'Out of budget this quarter', fingerprint);

    const row = await prisma.redemption.findUniqueOrThrow({ where: { id: redemptionId } });
    expect(row.approverId).toBe(admin.id);
    expect(row.decisionNote).toBe('Out of budget this quarter');
    expect(await prisma.auditLog.count({ where: { action: 'admin.redemption.rejected' } })).toBe(1);
  });
});

describe('the café counter', () => {
  let h: Harness;
  let user: { id: string };
  let operator: { id: string };
  let periodId: string;
  let code: string;
  let redemptionId: string;

  beforeEach(async () => {
    h = makeServices();
    user = await makeUser();
    operator = await makeUser({ roles: ['CAFE_OPERATOR'] });
    periodId = (await makePeriod({ status: 'OPEN' })).id;

    await prisma.wallet.create({
      data: { userId: user.id, periodId, earnedBalance: 500, lifetimeEarned: 500 },
    });
    await prisma.ledgerEntry.create({
      data: {
        userId: user.id,
        wallet: 'EARNED',
        type: 'RECEIVE',
        delta: 500,
        balanceAfter: 500,
        refType: 'Recognition',
        refId: '019fd400-0000-7000-8000-0000000000f1',
        periodId,
      },
    });

    const coffee = await makeRewardRow({
      cost: 40,
      category: 'CAFE',
      fulfillmentType: 'INSTANT_VOUCHER',
      requiresApproval: false,
      voucherTtlMinutes: 15,
    });
    const result = await h.redemptions.request(user.id, { rewardId: coffee.id });
    code = result.voucher?.code ?? '';
    redemptionId = result.redemptionId;
  });

  it('burns a valid code once', async () => {
    const burned = await h.vouchers.burn(code, operator.id, 'Made as decaf', fingerprint);
    expect(burned.cost).toBe(40);

    const row = await prisma.redemption.findUniqueOrThrow({ where: { id: redemptionId } });
    expect(row.status).toBe('FULFILLED');
    expect(await ledgerBalance(user.id)).toBe(460);
    expect((await walletOf(user.id, periodId)).heldBalance).toBe(0);
  });

  it('REFUSES THE SECOND SCAN of the same code', async () => {
    await h.vouchers.burn(code, operator.id, null, fingerprint);
    await expect(h.vouchers.burn(code, operator.id, null, fingerprint)).rejects.toThrow(
      /not valid/i,
    );

    // And the balance moved exactly once.
    expect(await ledgerBalance(user.id)).toBe(460);
    expect(await prisma.ledgerEntry.count({ where: { refId: redemptionId, type: 'REDEEM' } })).toBe(1);
  });

  it('accepts a code typed in lower case with stray spaces', async () => {
    // Counter staff type these by hand when the scanner fails.
    const burned = await h.vouchers.burn(`  ${code.toLowerCase()} `, operator.id, null, fingerprint);
    expect(burned.redemptionId).toBe(redemptionId);
  });

  it('refuses an expired code and does not settle the hold', async () => {
    await prisma.redemptionVoucher.update({
      where: { redemptionId },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    await expect(h.vouchers.burn(code, operator.id, null, fingerprint)).rejects.toThrow(/not valid/i);
    expect((await walletOf(user.id, periodId)).heldBalance).toBe(40);
  });

  it('peeking does not consume the code', async () => {
    const peeked = await h.vouchers.peek(code);
    expect(peeked.cost).toBe(40);

    // Still burnable afterwards.
    await expect(h.vouchers.burn(code, operator.id, null, fingerprint)).resolves.toBeTruthy();
  });

  it('does not distinguish a burned code from one that never existed', async () => {
    await h.vouchers.burn(code, operator.id, null, fingerprint);
    const burnedMessage = await h.vouchers.peek(code).catch((e: unknown) => messageOf(e));
    const missingMessage = await h.vouchers.peek('ZZZZZZZZ').catch((e: unknown) => messageOf(e));
    expect(burnedMessage).toBe(missingMessage);
  });
});

describe('the expiry sweep', () => {
  let h: Harness;
  let user: { id: string };
  let periodId: string;

  beforeEach(async () => {
    h = makeServices();
    user = await makeUser();
    periodId = (await makePeriod({ status: 'OPEN' })).id;

    await prisma.wallet.create({
      data: { userId: user.id, periodId, earnedBalance: 500, lifetimeEarned: 500 },
    });
    await prisma.ledgerEntry.create({
      data: {
        userId: user.id,
        wallet: 'EARNED',
        type: 'RECEIVE',
        delta: 500,
        balanceAfter: 500,
        refType: 'Recognition',
        refId: '019fd400-0000-7000-8000-0000000000f1',
        periodId,
      },
    });
  });

  async function expiredVoucher(): Promise<string> {
    const coffee = await makeRewardRow({
      cost: 40,
      category: 'CAFE',
      fulfillmentType: 'INSTANT_VOUCHER',
      requiresApproval: false,
      voucherTtlMinutes: 15,
    });
    const result = await h.redemptions.request(user.id, { rewardId: coffee.id });
    await prisma.redemptionVoucher.update({
      where: { redemptionId: result.redemptionId },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    return result.redemptionId;
  }

  it('returns the coins for a voucher nobody presented', async () => {
    await expiredVoucher();
    expect(await ledgerBalance(user.id)).toBe(460);

    expect(await h.vouchers.sweepExpired()).toEqual({ refunded: 1, failed: 0 });

    expect(await ledgerBalance(user.id)).toBe(500);
    expect((await walletOf(user.id, periodId)).heldBalance).toBe(0);
  });

  it('IS IDEMPOTENT — a second sweep refunds nothing', async () => {
    // It runs on a cron. A double firing must not pay twice.
    await expiredVoucher();
    await h.vouchers.sweepExpired();
    expect(await h.vouchers.sweepExpired()).toEqual({ refunded: 0, failed: 0 });
    expect(await ledgerBalance(user.id)).toBe(500);
  });

  it('leaves a live voucher alone', async () => {
    const coffee = await makeRewardRow({
      cost: 40,
      category: 'CAFE',
      fulfillmentType: 'INSTANT_VOUCHER',
      requiresApproval: false,
      voucherTtlMinutes: 15,
    });
    await h.redemptions.request(user.id, { rewardId: coffee.id });

    expect(await h.vouchers.sweepExpired()).toEqual({ refunded: 0, failed: 0 });
    expect(await ledgerBalance(user.id)).toBe(460);
  });

  it('does not refund a voucher that was burned before it expired', async () => {
    const operator = await makeUser({ roles: ['CAFE_OPERATOR'] });
    const coffee = await makeRewardRow({
      cost: 40,
      category: 'CAFE',
      fulfillmentType: 'INSTANT_VOUCHER',
      requiresApproval: false,
      voucherTtlMinutes: 15,
    });
    const result = await h.redemptions.request(user.id, { rewardId: coffee.id });
    await h.vouchers.burn(result.voucher?.code ?? '', operator.id, null, fingerprint);

    await prisma.redemptionVoucher.update({
      where: { redemptionId: result.redemptionId },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    expect(await h.vouchers.sweepExpired()).toEqual({ refunded: 0, failed: 0 });
    expect(await ledgerBalance(user.id)).toBe(460);
  });
});

describe('money is conserved across the whole lifecycle', () => {
  it('every path leaves the wallet equal to the ledger', async () => {
    const h = makeServices();
    const user = await makeUser();
    const admin = await makeUser();
    const operator = await makeUser({ roles: ['CAFE_OPERATOR'] });
    const periodId = (await makePeriod({ status: 'OPEN' })).id;

    await prisma.wallet.create({
      data: { userId: user.id, periodId, earnedBalance: 1_000, lifetimeEarned: 1_000 },
    });
    await prisma.ledgerEntry.create({
      data: {
        userId: user.id,
        wallet: 'EARNED',
        type: 'RECEIVE',
        delta: 1_000,
        balanceAfter: 1_000,
        refType: 'Recognition',
        refId: '019fd400-0000-7000-8000-0000000000f1',
        periodId,
      },
    });

    const approvalItem = await makeRewardRow({ cost: 100 });
    const instantItem = await makeRewardRow({
      cost: 40,
      category: 'CAFE',
      fulfillmentType: 'INSTANT_VOUCHER',
      requiresApproval: false,
      voucherTtlMinutes: 15,
    });

    // One of each ending: fulfilled, rejected, withdrawn, expired, and one left open.
    const fulfilled = await h.redemptions.request(user.id, { rewardId: approvalItem.id });
    await h.redemptions.approve(fulfilled.redemptionId, admin.id, null, fingerprint);
    await h.redemptions.fulfil(fulfilled.redemptionId, admin.id, null, fingerprint);

    const rejected = await h.redemptions.request(user.id, { rewardId: approvalItem.id });
    await h.redemptions.reject(rejected.redemptionId, admin.id, 'No budget', fingerprint);

    const withdrawn = await h.redemptions.request(user.id, { rewardId: approvalItem.id });
    await h.redemptions.cancelOwn(withdrawn.redemptionId, user.id, fingerprint);

    const burned = await h.redemptions.request(user.id, { rewardId: instantItem.id });
    await h.vouchers.burn(burned.voucher?.code ?? '', operator.id, null, fingerprint);

    const expired = await h.redemptions.request(user.id, { rewardId: instantItem.id });
    await prisma.redemptionVoucher.update({
      where: { redemptionId: expired.redemptionId },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    await h.vouchers.sweepExpired();

    const stillOpen = await h.redemptions.request(user.id, { rewardId: approvalItem.id });

    // Spent for real: one 100 hoodie and one 40 coffee. Everything else came back.
    const expected = 1_000 - 100 - 40 - 100; // minus the still-open hold
    const wallet = await prisma.wallet.findUniqueOrThrow({
      where: { userId_periodId: { userId: user.id, periodId } },
    });

    expect(await ledgerBalance(user.id)).toBe(expected);
    expect(wallet.earnedBalance).toBe(expected);
    // Only the open request is still holding anything.
    expect(wallet.heldBalance).toBe(100);
    expect(stillOpen.status).toBe('REQUESTED');
  });
});
