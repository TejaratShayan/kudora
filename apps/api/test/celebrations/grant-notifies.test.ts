import { describe, expect, it } from 'vitest';

import { CelebrationsService } from '../../src/celebrations/celebrations.service.js';
import { SettingsService } from '../../src/settings/settings.service.js';
import { makePeriod, makeUser, prisma } from '../setup/db.js';
import type { AppConfigService } from '../../src/config/config.service.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * Being told you were paid.
 *
 * A celebration grant is the only coin movement in the product that nobody
 * asked for: no colleague sent it, it appears in no feed, and it lands in a
 * balance somebody will look at days later. It also credits the EARNED wallet
 * without being a recognition — which is precisely why somebody's card moves
 * and their leaderboard row does not, and why the difference kept being
 * reported as a bug. If the person is never told, the only evidence they have
 * that anything happened is a number that changed for no visible reason.
 *
 * The existing grant tests re-implement the service's transaction against the
 * database rather than calling it, which is a fine way to test the at-most-once
 * constraint and no way at all to notice a missing notification. These drive the
 * service.
 */
const celebrations = (): CelebrationsService =>
  new CelebrationsService(
    { db: prisma } as unknown as PrismaService,
    new SettingsService({ db: prisma } as unknown as PrismaService),
    { company: { timezone: 'Asia/Tehran' } } as unknown as AppConfigService,
  );

let counter = 0;

async function celebrant(): Promise<{ id: string }> {
  const user = await makeUser();
  const period = await makePeriod({ status: 'OPEN' });
  await prisma.wallet.create({ data: { userId: user.id, periodId: period.id } });
  return user;
}

describe('a celebration grant tells the person', () => {
  it('RAISES A BIRTHDAY NOTIFICATION CARRYING THE AMOUNT', async () => {
    const user = await celebrant();

    await celebrations().grantOnce({
      userId: user.id,
      kind: 'BIRTHDAY',
      periodKey: `bday-${process.pid}-${++counter}`,
      amount: 100,
      yearsOfService: null,
      configSnapshot: { birthdayGrantAmount: 100 },
      reason: 'Birthday gift from the company',
    });

    const notification = await prisma.notification.findFirst({
      where: { userId: user.id, type: 'BIRTHDAY' },
    });

    expect(notification).not.toBeNull();
    // The AMOUNT, not just the fact. "There are Kudos in your wallet" leaves
    // somebody to work out how many by subtracting yesterday's balance.
    expect((notification?.payload as { amount?: number })?.amount).toBe(100);
    expect(notification?.readAt).toBeNull();
  });

  it('raises an anniversary one carrying the amount and the years', async () => {
    const user = await celebrant();

    await celebrations().grantOnce({
      userId: user.id,
      kind: 'ANNIVERSARY',
      periodKey: `anniv-${process.pid}-${++counter}`,
      amount: 175,
      yearsOfService: 3,
      configSnapshot: { baseAmount: 100, perYearAmount: 25 },
      reason: 'Work anniversary: 3 year(s) of service',
    });

    const payload = (
      await prisma.notification.findFirst({
        where: { userId: user.id, type: 'ANNIVERSARY' },
      })
    )?.payload as { amount?: number; yearsOfService?: number } | undefined;

    expect(payload?.amount).toBe(175);
    expect(payload?.yearsOfService).toBe(3);
  });

  it('raises exactly one, however many times the job re-runs', async () => {
    const user = await celebrant();
    const periodKey = `bday-${process.pid}-${++counter}`;
    const input = {
      userId: user.id,
      kind: 'BIRTHDAY' as const,
      periodKey,
      amount: 100,
      yearsOfService: null,
      configSnapshot: { birthdayGrantAmount: 100 },
      reason: 'Birthday gift from the company',
    };

    await celebrations().grantOnce(input);
    const second = await celebrations().grantOnce(input);

    // The SystemGrant unique constraint rolls the whole transaction back, so the
    // notification cannot be duplicated either — a person wished a happy
    // birthday four times by a retrying worker is its own kind of bug.
    expect(second.granted).toBe(false);
    expect(await prisma.notification.count({ where: { userId: user.id, type: 'BIRTHDAY' } })).toBe(1);
  });

  it('notifies NOBODY when there is no open period to pay from', async () => {
    // The grant is skipped rather than queued, so announcing it would be a lie.
    const user = await makeUser();
    await prisma.allowancePeriod.updateMany({ where: { status: 'OPEN' }, data: { status: 'CLOSED' } });

    const outcome = await celebrations().grantOnce({
      userId: user.id,
      kind: 'BIRTHDAY',
      periodKey: `bday-${process.pid}-${++counter}`,
      amount: 100,
      yearsOfService: null,
      configSnapshot: { birthdayGrantAmount: 100 },
      reason: 'Birthday gift from the company',
    });

    expect(outcome.granted).toBe(false);
    expect(await prisma.notification.count({ where: { userId: user.id } })).toBe(0);
  });
});
