import { beforeEach, describe, expect, it } from 'vitest';

import { AuditService } from '../../src/audit/audit.service.js';
import { CelebrationsService } from '../../src/celebrations/celebrations.service.js';
import { ModerationService } from '../../src/moderation/moderation.service.js';
import { PeriodRolloverService } from '../../src/periods/period-rollover.service.js';
import { RecognitionsService } from '../../src/recognitions/recognitions.service.js';
import { RedemptionsService } from '../../src/redemptions/redemptions.service.js';
import { SettingsService } from '../../src/settings/settings.service.js';
import { makePeriod, makeReward, makeSeason, makeUser, prisma } from '../setup/db.js';
import type { AppConfigService } from '../../src/config/config.service.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * An earned balance survives into the next period WHATEVER touches the wallet first.
 *
 * The carry used to live inside the monthly grant, which made it conditional on the
 * rollover reaching that person before anything else did. It does not always: it
 * skips anybody resolving to a zero allowance, its roster excludes the suspended and
 * the inactive, and it opens the period before it starts granting — so a recognition,
 * a redemption or a birthday grant could create the row first, at zero, and the
 * balance was simply gone. The next month's rollover then carried from THAT row, so
 * the loss was permanent.
 *
 * Each test below drives one of those paths as the first thing to touch a new period
 * and asserts the balance is still there. They are deliberately about coins rather
 * than about which function created the row — that is the bug the shape of the old
 * code made possible.
 */

const TZ = 'Asia/Tehran';
const MESSAGE = 'Stayed late to unblock the customer, and never mentioned it afterwards.';

const prismaService = (): PrismaService => ({ db: prisma }) as unknown as PrismaService;
const config = (): AppConfigService =>
  ({ company: { timezone: TZ } }) as unknown as AppConfigService;

/** A wallet from a month that has closed, holding what the person had earned. */
async function lastMonth(
  userId: string,
  balances: { earnedBalance?: number; heldBalance?: number; lifetimeEarned?: number },
): Promise<string> {
  const period = await makePeriod({ year: 2025, month: 1, status: 'CLOSED' });
  await prisma.wallet.create({ data: { userId, periodId: period.id, ...balances } });
  return period.id;
}

describe('an earned balance crosses the period boundary', () => {
  describe('when a recognition is the first thing to touch the new period', () => {
    let service: RecognitionsService;
    let sender: { id: string };
    let receiver: { id: string };
    let periodId: string;
    let tagId: string;

    beforeEach(async () => {
      const db = prismaService();
      const settings = new SettingsService(db);
      service = new RecognitionsService(db, settings, new ModerationService(db, settings), config());

      sender = await makeUser();
      receiver = await makeUser();
      await makeSeason();

      await lastMonth(receiver.id, { earnedBalance: 730, heldBalance: 60, lifetimeEarned: 900 });

      periodId = (await makePeriod({ year: 2026, month: 2, status: 'OPEN' })).id;
      await prisma.wallet.create({
        data: { userId: sender.id, periodId, givingBalance: 1_000 },
      });

      const tag = await prisma.tag.create({
        data: {
          slug: `carry-${process.pid}-${Date.now()}`,
          label: { en: 'Ownership', fa: 'مالکیت' },
          icon: 'flag',
          color: '#F2A93B',
        },
        select: { id: true },
      });
      tagId = tag.id;
    });

    it('ADDS to what they had, rather than starting them at zero', async () => {
      await service.send(sender.id, {
        receiverIds: [receiver.id],
        amount: 50,
        message: MESSAGE,
        tagIds: [tagId],
      });

      const wallet = await prisma.wallet.findUniqueOrThrow({
        where: { userId_periodId: { userId: receiver.id, periodId } },
      });
      expect(wallet.earnedBalance).toBe(780);
      expect(wallet.lifetimeEarned).toBe(950);
    });

    it('carries an open hold too, so the voucher it backs stays refundable', async () => {
      await service.send(sender.id, {
        receiverIds: [receiver.id],
        amount: 50,
        message: MESSAGE,
        tagIds: [tagId],
      });

      const wallet = await prisma.wallet.findUniqueOrThrow({
        where: { userId_periodId: { userId: receiver.id, periodId } },
      });
      expect(wallet.heldBalance).toBe(60);
    });

    it('leaves the ledger agreeing with the wallet it produced', async () => {
      await service.send(sender.id, {
        receiverIds: [receiver.id],
        amount: 50,
        message: MESSAGE,
        tagIds: [tagId],
      });

      const last = await prisma.ledgerEntry.findFirstOrThrow({
        where: { userId: receiver.id, wallet: 'EARNED' },
        orderBy: { createdAt: 'desc' },
      });
      const wallet = await prisma.wallet.findUniqueOrThrow({
        where: { userId_periodId: { userId: receiver.id, periodId } },
      });
      // `balanceAfter` is an absolute figure, so it has to be read against the
      // CARRIED balance — not against a running total of this period alone.
      expect(last.balanceAfter).toBe(wallet.earnedBalance);
    });
  });

  describe('when a redemption is the first thing to touch the new period', () => {
    it('SPENDS the carried balance instead of refusing the purchase', async () => {
      const db = prismaService();
      const settings = new SettingsService(db);
      const service = new RedemptionsService(db, settings, new AuditService(db), config());

      const user = await makeUser();
      await lastMonth(user.id, { earnedBalance: 300 });
      const periodId = (await makePeriod({ year: 2026, month: 3, status: 'OPEN' })).id;

      const reward = await makeReward({ cost: 100, requiresApproval: false });

      // Before the carry moved into `ensureWallet` this threw: the wallet was
      // created empty by this very request, so the balance check read zero.
      const result = await service.request(user.id, { rewardId: reward.id });
      expect(result.cost).toBe(100);

      const wallet = await prisma.wallet.findUniqueOrThrow({
        where: { userId_periodId: { userId: user.id, periodId } },
      });
      expect(wallet.earnedBalance).toBe(200);
      expect(wallet.heldBalance).toBe(100);
    });
  });

  describe('when a celebration grant is the first thing to touch the new period', () => {
    it('pays ON TOP of the carried balance', async () => {
      const db = prismaService();
      const service = new CelebrationsService(db, new SettingsService(db), config());

      const user = await makeUser();
      await lastMonth(user.id, { earnedBalance: 200, lifetimeEarned: 200 });
      const periodId = (await makePeriod({ year: 2026, month: 4, status: 'OPEN' })).id;

      const outcome = await service.grantOnce({
        userId: user.id,
        kind: 'BIRTHDAY',
        periodKey: '2026',
        amount: 100,
        yearsOfService: null,
        configSnapshot: { birthdayGrantAmount: 100 },
        reason: 'Birthday gift from the company',
      });
      expect(outcome.granted).toBe(true);

      const wallet = await prisma.wallet.findUniqueOrThrow({
        where: { userId_periodId: { userId: user.id, periodId } },
      });
      expect(wallet.earnedBalance).toBe(300);

      const entry = await prisma.ledgerEntry.findFirstOrThrow({
        where: { userId: user.id, type: 'BIRTHDAY_GRANT' },
      });
      // Read inside the locking statement now, not through the upsert before it.
      expect(entry.balanceAfter).toBe(300);
    });
  });

  describe('when the rollover reaches somebody entitled to nothing', () => {
    it('STILL gives them a wallet, carrying what they had earned', async () => {
      const db = prismaService();
      const service = new PeriodRolloverService(
        db,
        new SettingsService(db),
        new AuditService(db),
        { company: { timezone: TZ }, periodRolloverCron: '0 0 1 * *' } as unknown as AppConfigService,
      );

      const admin = await makeUser();
      const user = await makeUser();
      await lastMonth(user.id, { earnedBalance: 400, lifetimeEarned: 400 });

      /*
       * Zero is a real configuration — it is how somebody is stopped from giving
       * without deactivating their account — and the rollover used to `continue`
       * past them, which meant nothing ever created their wallet for the new
       * period and the first send or purchase zeroed them.
       */
      await prisma.userAllowanceOverride.create({
        data: { userId: user.id, amount: 0, reason: 'On leave; not giving this quarter.', updatedBy: admin.id },
      });

      const summary = await (
        service as unknown as { execute(actorId: string | null): Promise<{ noAllowance: number; periodId: string }> }
      ).execute(null);

      expect(summary.noAllowance).toBe(1);

      const wallet = await prisma.wallet.findUniqueOrThrow({
        where: { userId_periodId: { userId: user.id, periodId: summary.periodId } },
      });
      expect(wallet.earnedBalance).toBe(400);
      // Entitled to nothing means exactly that: a wallet, and no allowance in it.
      expect(wallet.givingBalance).toBe(0);
      expect(
        await prisma.ledgerEntry.count({ where: { userId: user.id, type: 'MONTHLY_GRANT' } }),
      ).toBe(0);
    });
  });
});
