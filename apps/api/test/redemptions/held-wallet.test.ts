import { beforeEach, describe, expect, it } from 'vitest';

import { AuditService } from '../../src/audit/audit.service.js';
import { RedemptionsService } from '../../src/redemptions/redemptions.service.js';
import { SettingsService } from '../../src/settings/settings.service.js';
import { SettlementService } from '../../src/settlement/settlement.service.js';
import { VouchersService } from '../../src/redemptions/vouchers.service.js';
import { makePeriod, makeReward, makeUser, prisma } from '../setup/db.js';
import type { AppConfigService } from '../../src/config/config.service.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * Settling a hold touches ONE wallet: the one the coins are held on.
 *
 * Both places that close a hold — the counter burn and the admin fulfilment —
 * wrote it as `updateMany({ where: { userId, ...(period ? { periodId } : {}) } })`.
 * With a period open that is correct. With none open, which is every moment between
 * a period closing and the next rollover running, the filter collapses to the user
 * alone and the decrement lands on EVERY wallet that person has ever had, rewriting
 * the held figure on months that closed long ago.
 *
 * Keeping the counter working when the rollover has not run is worth having. Editing
 * closed months to do it is not.
 */

const fingerprint = { ip: '10.0.0.9', userAgent: 'vitest' };
const TZ = 'Asia/Tehran';

describe('burning a voucher with no period open', () => {
  let vouchers: VouchersService;
  let redemptions: RedemptionsService;
  let user: { id: string };
  let operator: { id: string };
  let stale: string;
  let current: string;

  beforeEach(async () => {
    const db = { db: prisma } as unknown as PrismaService;
    const audit = new AuditService(db);
    const settings = new SettingsService(db);
    const config = { company: { timezone: TZ } } as unknown as AppConfigService;

    redemptions = new RedemptionsService(db, settings, audit, config);
    vouchers = new VouchersService(db, audit, new SettlementService(db, settings, audit));

    user = await makeUser();
    operator = await makeUser({ roles: ['CAFE_OPERATOR'] });

    // A month that closed long ago, with its own figures on the books.
    stale = (await makePeriod({ year: 2025, month: 1, status: 'CLOSED' })).id;
    await prisma.wallet.create({
      data: { userId: user.id, periodId: stale, earnedBalance: 999, heldBalance: 999 },
    });

    current = (await makePeriod({ year: 2026, month: 2, status: 'OPEN' })).id;
    await prisma.wallet.create({
      data: { userId: user.id, periodId: current, earnedBalance: 200 },
    });
  });

  it('LEAVES A CLOSED MONTH ALONE', async () => {
    const reward = await makeReward({ cost: 60, requiresApproval: false });
    const request = await redemptions.request(user.id, { rewardId: reward.id });
    const code = request.voucher?.code;
    expect(code).toBeDefined();

    // The period closes before anybody collects the coffee, and the rollover for
    // the next one has not run yet.
    await prisma.allowancePeriod.update({
      where: { id: current },
      data: { status: 'CLOSED', closedAt: new Date() },
    });

    await vouchers.burn(code!, operator.id, null, fingerprint);

    const before = await prisma.wallet.findUniqueOrThrow({
      where: { userId_periodId: { userId: user.id, periodId: stale } },
    });
    expect(before.heldBalance).toBe(999);
    expect(before.earnedBalance).toBe(999);

    const now = await prisma.wallet.findUniqueOrThrow({
      where: { userId_periodId: { userId: user.id, periodId: current } },
    });
    // The hold closes on the wallet it was taken against: held released, and the
    // coins stay spent because they left at REDEEM_HOLD.
    expect(now.heldBalance).toBe(0);
    expect(now.earnedBalance).toBe(140);
  });
});
