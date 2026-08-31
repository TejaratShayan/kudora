import { describe, expect, it } from 'vitest';

import { AuditService } from '../../src/audit/audit.service.js';
import { PeriodRolloverService } from '../../src/periods/period-rollover.service.js';
import { SettingsService } from '../../src/settings/settings.service.js';
import { makeUser, prisma } from '../setup/db.js';
import type { AppConfigService } from '../../src/config/config.service.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * The monthly grant, which had no code.
 *
 * `PERIOD_ROLLOVER_CRON` sat in the environment schema and the ConfigMap from
 * the beginning and nothing read it. Only `prisma/seed.ts` ever created an
 * `AllowancePeriod` or a `Wallet`, and the seed is a development fixture — so on
 * a real deployment no period was ever open, `GET /me` returned `wallet: null`
 * for everybody, and nobody could give anything. Waiting for the first of the
 * month would not have helped: there was nothing to wait for.
 *
 * Idempotence is the property under test everywhere here, because a grant is
 * money and this runs on a cron, on an admin button, and on a worker retry.
 */

function service(): PeriodRolloverService {
  const prismaService = { db: prisma } as unknown as PrismaService;
  return new PeriodRolloverService(
    prismaService,
    new SettingsService(prismaService),
    new AuditService(prismaService),
    {
      company: { timezone: 'Asia/Tehran' },
      periodRolloverCron: '0 0 1 * *',
    } as unknown as AppConfigService,
  );
}

/** `run` takes the advisory lock; `execute` is the work. */
const execute = (svc: PeriodRolloverService): Promise<{
  periodId: string;
  granted: number;
  alreadyGranted: number;
  opened: boolean;
  closedPrevious: number;
}> =>
  (
    svc as unknown as {
      execute(actorId: string | null): Promise<{
        periodId: string;
        granted: number;
        alreadyGranted: number;
        opened: boolean;
        closedPrevious: number;
      }>;
    }
  ).execute(null);

describe('period rollover', () => {
  it('opens a period and gives everyone a wallet with a balance', async () => {
    const user = await makeUser();

    const summary = await execute(service());

    const wallet = await prisma.wallet.findUnique({
      where: { userId_periodId: { userId: user.id, periodId: summary.periodId } },
    });
    expect(wallet).not.toBeNull();
    expect(wallet?.givingBalance).toBeGreaterThan(0);
  });

  it('writes the grant to the LEDGER, which is what the balance has to agree with', async () => {
    const user = await makeUser();
    const summary = await execute(service());

    const entry = await prisma.ledgerEntry.findFirst({
      where: { userId: user.id, type: 'MONTHLY_GRANT', refId: summary.periodId },
    });
    expect(entry?.wallet).toBe('GIVING');

    const wallet = await prisma.wallet.findUniqueOrThrow({
      where: { userId_periodId: { userId: user.id, periodId: summary.periodId } },
    });
    expect(entry?.balanceAfter).toBe(wallet.givingBalance);
  });

  it('DOES NOT PAY TWICE — the whole point, since this runs on a cron and a button', async () => {
    const user = await makeUser();

    const first = await execute(service());
    const balanceAfterFirst = (
      await prisma.wallet.findUniqueOrThrow({
        where: { userId_periodId: { userId: user.id, periodId: first.periodId } },
      })
    ).givingBalance;

    const second = await execute(service());

    expect(second.periodId).toBe(first.periodId);
    expect(second.granted).toBe(0);
    expect(second.alreadyGranted).toBeGreaterThan(0);

    const balanceAfterSecond = (
      await prisma.wallet.findUniqueOrThrow({
        where: { userId_periodId: { userId: user.id, periodId: first.periodId } },
      })
    ).givingBalance;
    expect(balanceAfterSecond).toBe(balanceAfterFirst);

    expect(
      await prisma.ledgerEntry.count({
        where: { userId: user.id, type: 'MONTHLY_GRANT', refId: first.periodId },
      }),
    ).toBe(1);
  });

  it('leaves exactly one period OPEN', async () => {
    await makeUser();
    await execute(service());

    // Two open periods would make `findFirst({ status: 'OPEN' })` — which is how
    // the rest of the product finds "the" period — return either one.
    expect(await prisma.allowancePeriod.count({ where: { status: 'OPEN' } })).toBe(1);
  });

  it('skips suspended people and service accounts', async () => {
    const suspended = await makeUser();
    await prisma.user.update({
      where: { id: suspended.id },
      data: { suspendedAt: new Date(), suspendedReason: 'Test' },
    });
    const robot = await makeUser();
    await prisma.user.update({
      where: { id: robot.id },
      data: { isServiceAccount: true, hideFromLeaderboard: true },
    });

    const summary = await execute(service());

    for (const id of [suspended.id, robot.id]) {
      const wallet = await prisma.wallet.findUnique({
        where: { userId_periodId: { userId: id, periodId: summary.periodId } },
      });
      expect(wallet).toBeNull();
    }
  });

  it('records it in the change log', async () => {
    await makeUser();
    const summary = await execute(service());

    const entry = await prisma.auditLog.findFirst({
      where: { action: 'admin.period.opened', entityId: summary.periodId },
      orderBy: { id: 'desc' },
    });
    expect(entry).not.toBeNull();
  });
});
