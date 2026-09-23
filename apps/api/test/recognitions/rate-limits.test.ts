import { beforeEach, describe, expect, it } from 'vitest';

import { ModerationService } from '../../src/moderation/moderation.service.js';
import { RecognitionsService } from '../../src/recognitions/recognitions.service.js';
import { SettingsService } from '../../src/settings/settings.service.js';
import { startOfLocalDay } from '../../src/common/time/company-time.js';
import { makeSeason, makeUser, prisma } from '../setup/db.js';
import type { AppConfigService } from '../../src/config/config.service.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * The two anti-collusion limits, and the windows they are counted over.
 *
 * Both were rolling — `now - 24h` and `now - 30 days` — which is neither what the
 * settings are named after nor what the refusals say. The per-recipient one was
 * the reported fault: a new month had started, the message said "you have already
 * thanked that person 5 times this month", and the count was still reaching back
 * into the month before. The answer stayed no for another week and a half, for a
 * reason nobody could see on a calendar.
 *
 * "This month" means the open allowance period — the Jalali month the giving
 * allowance itself resets on — and "a day" means a day in company time.
 */

const TZ = 'Asia/Tehran';
const MESSAGE = 'Rewrote the import so the nightly run stopped waking people at 03:00.';
const config = { company: { timezone: TZ } } as unknown as AppConfigService;

const daysAgo = (n: number): Date => new Date(Date.now() - n * 24 * 3600_000);

describe('the limits on sending', () => {
  let service: RecognitionsService;
  let sender: { id: string };
  let receiver: { id: string };
  let periodId: string;
  let tagId: string;

  /** A period that opened `openedDaysAgo` ago, whenever the suite happens to run. */
  async function periodOpenedDaysAgo(openedDaysAgo: number): Promise<string> {
    const opensAt = daysAgo(openedDaysAgo);
    const row = await prisma.allowancePeriod.create({
      data: {
        year: 1405,
        month: 7,
        defaultAmount: 500,
        opensAt,
        closesAt: new Date(opensAt.getTime() + 31 * 24 * 3600_000),
        status: 'OPEN',
      },
      select: { id: true },
    });
    return row.id;
  }

  async function history(opts: {
    receiverId: string;
    createdAt: Date;
    count: number;
  }): Promise<void> {
    for (let i = 0; i < opts.count; i++) {
      await prisma.recognition.create({
        data: {
          senderId: sender.id,
          receiverId: opts.receiverId,
          amount: 10,
          spendableAmount: 10,
          message: MESSAGE,
          createdAt: opts.createdAt,
        },
      });
    }
  }

  beforeEach(async () => {
    const db = { db: prisma } as unknown as PrismaService;
    const settings = new SettingsService(db);
    service = new RecognitionsService(db, settings, new ModerationService(db, settings), config);

    sender = await makeUser();
    receiver = await makeUser();
    await makeSeason();

    const tag = await prisma.tag.create({
      data: {
        slug: `rl-${process.pid}-${Date.now()}`,
        label: { en: 'Craft', fa: 'مهارت' },
        icon: 'flag',
        color: '#F2A93B',
      },
      select: { id: true },
    });
    tagId = tag.id;
  });

  async function fundSender(): Promise<void> {
    await prisma.wallet.create({
      data: { userId: sender.id, periodId, givingBalance: 1_000 },
    });
  }

  const send = (to: string = receiver.id) =>
    service.send(sender.id, {
      receiverIds: [to],
      amount: 10,
      message: MESSAGE,
      tagIds: [tagId],
    });

  describe('how many times you may thank one person', () => {
    it('DOES NOT COUNT LAST MONTH — a new period starts the count again', async () => {
      // The period opened three days ago; the five thank-yous are from before it.
      periodId = await periodOpenedDaysAgo(3);
      await fundSender();
      await history({ receiverId: receiver.id, createdAt: daysAgo(10), count: 5 });

      // Under the old rolling 30 days this was refused for another twenty days.
      const result = await send();
      expect(result.totalCharged).toBe(10);
    });

    it('still refuses the sixth one INSIDE the period', async () => {
      periodId = await periodOpenedDaysAgo(10);
      await fundSender();
      await history({ receiverId: receiver.id, createdAt: daysAgo(3), count: 5 });

      await expect(send()).rejects.toThrow(/already thanked that person/i);
    });

    it('counts each colleague separately', async () => {
      periodId = await periodOpenedDaysAgo(10);
      await fundSender();
      await history({ receiverId: receiver.id, createdAt: daysAgo(3), count: 5 });

      const somebodyElse = await makeUser();
      const result = await send(somebodyElse.id);
      expect(result.totalCharged).toBe(10);
    });
  });

  describe('how many you may send in a day', () => {
    /**
     * One second before local midnight is always yesterday and always inside the
     * last 24 hours, whatever time of day the suite runs at — which is exactly
     * the gap between the rule as written and the rule as implemented.
     */
    const lastNight = (): Date => new Date(startOfLocalDay(new Date(), TZ).getTime() - 1_000);

    it('STARTS AGAIN AT MIDNIGHT, rather than trailing 24 hours behind', async () => {
      periodId = await periodOpenedDaysAgo(10);
      await fundSender();

      // Fifteen sent yesterday evening, each to a different person so the
      // per-recipient limit is not what refuses this.
      for (let i = 0; i < 15; i++) {
        const other = await makeUser();
        await history({ receiverId: other.id, createdAt: lastNight(), count: 1 });
      }

      const result = await send();
      expect(result.totalCharged).toBe(10);
    });

    it('still refuses the sixteenth one sent TODAY', async () => {
      periodId = await periodOpenedDaysAgo(10);
      await fundSender();

      const justAfterMidnight = new Date(startOfLocalDay(new Date(), TZ).getTime() + 1_000);
      for (let i = 0; i < 15; i++) {
        const other = await makeUser();
        await history({ receiverId: other.id, createdAt: justAfterMidnight, count: 1 });
      }

      await expect(send()).rejects.toThrow(/at most 15 recognitions a day/i);
    });
  });
});
