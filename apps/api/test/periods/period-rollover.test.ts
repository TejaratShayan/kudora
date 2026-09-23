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
interface Summary {
  periodId: string;
  granted: number;
  alreadyGranted: number;
  toppedUp: number;
  overGranted: number;
  totalKudos: number;
  opened: boolean;
  closedPrevious: number;
}

const execute = (svc: PeriodRolloverService): Promise<Summary> =>
  (svc as unknown as { execute(actorId: string | null): Promise<Summary> }).execute(null);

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

  /**
   * This runs every night now, because the first of a Jalali month is not
   * something cron can name (see PERIOD_ROLLOVER_CRON). Twenty-nine of those
   * thirty runs open nothing and grant nobody, and an entry saying "period
   * opened" on each of them would leave nobody able to tell which night was the
   * one that did.
   */
  it('SAYS NOTHING on a night when nothing changed', async () => {
    await makeUser();
    const summary = await execute(service());

    const after = await execute(service());
    expect(after.granted).toBe(0);
    expect(after.opened).toBe(false);

    const entries = await prisma.auditLog.count({
      where: { action: 'admin.period.opened', entityId: summary.periodId },
    });
    expect(entries).toBe(1);
  });
});

/**
 * The rollover as a TRUE-UP rather than a one-shot.
 *
 * Reported from production: a department rule said Management should get 1000,
 * the rollover had already run, and everybody kept the 500 company default.
 * The first version skipped anybody who had a grant row at all, so the only
 * remedy was editing the ledger by hand — the one thing an append-only ledger
 * exists to prevent.
 */
describe('correcting an allowance after the rollover has run', () => {
  it('TOPS UP somebody whose rule was written after they were granted', async () => {
    const user = await makeUser();
    const first = await execute(service());

    const before = await prisma.wallet.findUniqueOrThrow({
      where: { userId_periodId: { userId: user.id, periodId: first.periodId } },
    });

    // The administrator notices Management should get more, and says so.
    await prisma.userAllowanceOverride.create({
      data: { userId: user.id, amount: before.givingBalance + 500, reason: 'Management tier, agreed with HR', updatedBy: user.id },
    });

    const second = await execute(service());

    const after = await prisma.wallet.findUniqueOrThrow({
      where: { userId_periodId: { userId: user.id, periodId: first.periodId } },
    });
    expect(after.givingBalance).toBe(before.givingBalance + 500);
    expect(second.toppedUp).toBeGreaterThan(0);
  });

  it('posts the difference, not a second full grant', async () => {
    const user = await makeUser();
    const first = await execute(service());
    const original = (
      await prisma.wallet.findUniqueOrThrow({
        where: { userId_periodId: { userId: user.id, periodId: first.periodId } },
      })
    ).givingBalance;

    await prisma.userAllowanceOverride.create({
      data: { userId: user.id, amount: original + 300, reason: 'Correction to the department tier', updatedBy: user.id },
    });
    await execute(service());

    const entries = await prisma.ledgerEntry.findMany({
      where: {
        userId: user.id,
        type: { in: ['MONTHLY_GRANT', 'ADMIN_ADJUST'] },
        refId: first.periodId,
      },
      orderBy: { id: 'asc' },
    });
    // Two entries, and the second is the SHORTFALL — the ledger reads as a
    // correction rather than as a duplicate payment. It is an ADMIN_ADJUST
    // because `LedgerEntry` has a unique key on (userId, type, refType, refId):
    // a second MONTHLY_GRANT for one period is impossible by construction, which
    // is a better guarantee than any check in the service.
    expect(entries).toHaveLength(2);
    expect(entries[1]?.type).toBe('ADMIN_ADJUST');
    expect(entries[1]?.delta).toBe(300);
    expect(entries[1]?.reason).toContain('corrected');
  });

  it('still does nothing when the amount has not changed', async () => {
    await makeUser();
    const first = await execute(service());
    const second = await execute(service());

    expect(second.toppedUp).toBe(0);
    expect(second.granted).toBe(0);
    expect(second.alreadyGranted).toBeGreaterThan(0);
    expect(second.periodId).toBe(first.periodId);
  });

  /**
   * A surplus is reported and left alone. The coins may already have been given
   * away, and reversing a grant somebody has spent would put the wallet behind
   * the ledger or refuse a send that was legitimate when it was made.
   */
  it('does NOT claw back when an allowance is lowered', async () => {
    const user = await makeUser();
    const first = await execute(service());
    const original = (
      await prisma.wallet.findUniqueOrThrow({
        where: { userId_periodId: { userId: user.id, periodId: first.periodId } },
      })
    ).givingBalance;

    await prisma.userAllowanceOverride.create({
      data: { userId: user.id, amount: Math.max(1, original - 200), reason: 'Lowered after a role change', updatedBy: user.id },
    });
    const second = await execute(service());

    const after = await prisma.wallet.findUniqueOrThrow({
      where: { userId_periodId: { userId: user.id, periodId: first.periodId } },
    });
    expect(after.givingBalance).toBe(original);
    // Counted, so the administrator is told it did not apply retroactively
    // rather than discovering it next month.
    expect(second.overGranted).toBeGreaterThan(0);
  });
});

/**
 * Reported: "my roles are {EMPLOYEE, SUPER_ADMIN}, I set 1000 for
 * مدیر سامانه, and the rollover still gave me the company default."
 *
 * Reproduced exactly rather than reasoned about, because the resolution order
 * has four tiers and any of them could have been the one that matched.
 */
describe('a role rule reaches somebody who holds that role among others', () => {
  it('grants the ROLE amount, not the company default', async () => {
    const admin = await makeUser({ roles: ['EMPLOYEE', 'SUPER_ADMIN'] });
    await prisma.allowanceRule.create({
      data: { departmentId: null, role: 'SUPER_ADMIN', amount: 1000, updatedBy: admin.id },
    });

    const summary = await execute(service());

    const wallet = await prisma.wallet.findUniqueOrThrow({
      where: { userId_periodId: { userId: admin.id, periodId: summary.periodId } },
    });
    expect(wallet.givingBalance).toBe(1000);
  });

  it('and an ordinary employee is untouched by it', async () => {
    const admin = await makeUser({ roles: ['EMPLOYEE', 'SUPER_ADMIN'] });
    const employee = await makeUser();
    await prisma.allowanceRule.create({
      data: { departmentId: null, role: 'SUPER_ADMIN', amount: 1000, updatedBy: admin.id },
    });

    const summary = await execute(service());

    const wallet = await prisma.wallet.findUniqueOrThrow({
      where: { userId_periodId: { userId: employee.id, periodId: summary.periodId } },
    });
    expect(wallet.givingBalance).not.toBe(1000);
  });

  /** The reported remedy: the rule was written after the grant had already run. */
  it('TOPS UP an existing grant when the rule is added afterwards', async () => {
    const admin = await makeUser({ roles: ['EMPLOYEE', 'SUPER_ADMIN'] });
    const first = await execute(service());

    await prisma.allowanceRule.create({
      data: { departmentId: null, role: 'SUPER_ADMIN', amount: 1000, updatedBy: admin.id },
    });
    await execute(service());

    const wallet = await prisma.wallet.findUniqueOrThrow({
      where: { userId_periodId: { userId: admin.id, periodId: first.periodId } },
    });
    expect(wallet.givingBalance).toBe(1000);
  });
});

/**
 * THE REPORTED CONFIGURATION, exactly as it stands in production.
 *
 *   EMPLOYEE 500 · TEAM_LEAD 600 · HR_ADMIN 800 · SUPER_ADMIN 1000
 *
 * and a person holding {EMPLOYEE, SUPER_ADMIN} was granted 500.
 *
 * The earlier test passed because it wrote ONE role rule. With four, two of them
 * match the same person at the same specificity, and the winner used to be
 * whichever row the database returned first.
 */
describe('several role rules, and a person holding several roles', () => {
  async function writeTheLadder(author: string): Promise<void> {
    for (const [role, amount] of [
      ['EMPLOYEE', 500],
      ['TEAM_LEAD', 600],
      ['HR_ADMIN', 800],
      ['SUPER_ADMIN', 1000],
    ] as const) {
      await prisma.allowanceRule.create({
        data: { departmentId: null, role, amount, updatedBy: author },
      });
    }
  }

  it('pays the MOST SENIOR role, not whichever rule the database returned first', async () => {
    const admin = await makeUser({ roles: ['EMPLOYEE', 'SUPER_ADMIN'] });
    await writeTheLadder(admin.id);

    const summary = await execute(service());

    const wallet = await prisma.wallet.findUniqueOrThrow({
      where: { userId_periodId: { userId: admin.id, periodId: summary.periodId } },
    });
    // 500 here is the EMPLOYEE rule winning a tie — the reported bug.
    expect(wallet.givingBalance).toBe(1000);
  });

  it('an HR admin gets 800, not 1000 and not 500', async () => {
    const author = await makeUser();
    const hr = await makeUser({ roles: ['EMPLOYEE', 'HR_ADMIN'] });
    await writeTheLadder(author.id);

    const summary = await execute(service());

    const wallet = await prisma.wallet.findUniqueOrThrow({
      where: { userId_periodId: { userId: hr.id, periodId: summary.periodId } },
    });
    expect(wallet.givingBalance).toBe(800);
  });

  it('somebody with only EMPLOYEE still gets the EMPLOYEE rule', async () => {
    const author = await makeUser();
    const person = await makeUser();
    await writeTheLadder(author.id);

    const summary = await execute(service());

    const wallet = await prisma.wallet.findUniqueOrThrow({
      where: { userId_periodId: { userId: person.id, periodId: summary.periodId } },
    });
    expect(wallet.givingBalance).toBe(500);
  });

  /**
   * Seniority, not "the largest amount". Capping a senior role BELOW the others
   * is a legitimate thing to configure, and a highest-wins tie-break would make
   * it impossible to express.
   */
  it('honours a senior role configured LOWER than a junior one', async () => {
    const admin = await makeUser({ roles: ['EMPLOYEE', 'SUPER_ADMIN'] });
    await prisma.allowanceRule.create({
      data: { departmentId: null, role: 'EMPLOYEE', amount: 500, updatedBy: admin.id },
    });
    await prisma.allowanceRule.create({
      data: { departmentId: null, role: 'SUPER_ADMIN', amount: 100, updatedBy: admin.id },
    });

    const summary = await execute(service());

    const wallet = await prisma.wallet.findUniqueOrThrow({
      where: { userId_periodId: { userId: admin.id, periodId: summary.periodId } },
    });
    expect(wallet.givingBalance).toBe(100);
  });
});

/**
 * WHAT CROSSES A PERIOD BOUNDARY AND WHAT DOES NOT.
 *
 * `Wallet` is keyed on (user, period), so a new period is a new row starting at
 * zero. That is right for the giving allowance, which is monthly and expires —
 * the countdown on the balances card exists to say so. It is wrong for earned
 * coins, which the schema states never expire: on the first of the next month
 * everybody's earned balance would silently have become zero, including any open
 * redemption hold, leaving a voucher reserved against coins the wallet no longer
 * admitted to having.
 *
 * ── Why these call `grant` directly ──────────────────────────────────────────
 *
 * `execute` always targets the CURRENT Jalali month, so it cannot be made to
 * open a second period inside a test — creating one and running it again simply
 * finds the same (year, month) row. The first version of these tests did exactly
 * that and passed against the broken code, which is a worse outcome than no test
 * at all. Reaching the private method is the only way to exercise the boundary.
 */
describe('crossing into the next period', () => {
  const grantFor = (
    svc: PeriodRolloverService,
    userId: string,
    periodId: string,
    amount: number,
  ): Promise<{ outcome: string; delta: number }> =>
    (
      svc as unknown as {
        grant(u: string, p: string, a: number): Promise<{ outcome: string; delta: number }>;
      }
    ).grant(userId, periodId, amount);

  let counter = 0;
  async function period(year: number): Promise<string> {
    const row = await prisma.allowancePeriod.create({
      data: {
        year,
        month: (counter++ % 12) + 1,
        defaultAmount: 500,
        opensAt: new Date(`${year}-01-01T00:00:00Z`),
        closesAt: new Date(`${year}-02-01T00:00:00Z`),
        status: 'CLOSED',
      },
      select: { id: true },
    });
    return row.id;
  }

  it('CARRIES the earned balance, which never expires', async () => {
    const user = await makeUser();
    const before = await period(2901);
    await prisma.wallet.create({
      data: {
        userId: user.id,
        periodId: before,
        earnedBalance: 730,
        heldBalance: 60,
        lifetimeEarned: 900,
      },
    });

    const after = await period(2902);
    await grantFor(service(), user.id, after, 500);

    const wallet = await prisma.wallet.findUniqueOrThrow({
      where: { userId_periodId: { userId: user.id, periodId: after } },
    });
    expect(wallet.earnedBalance).toBe(730);
    // An open hold outlives the month it was taken in, or the voucher is
    // reserved against coins the wallet no longer admits to having.
    expect(wallet.heldBalance).toBe(60);
    expect(wallet.lifetimeEarned).toBe(900);
  });

  it('does NOT carry the giving allowance, which is the point of it expiring', async () => {
    const user = await makeUser();
    const before = await period(2903);
    await prisma.wallet.create({
      data: { userId: user.id, periodId: before, givingBalance: 470 },
    });

    const after = await period(2904);
    await grantFor(service(), user.id, after, 500);

    const wallet = await prisma.wallet.findUniqueOrThrow({
      where: { userId_periodId: { userId: user.id, periodId: after } },
    });
    // This month's grant alone — not last month's leftovers on top of it.
    expect(wallet.givingBalance).toBe(500);
  });

  it('re-seeds nothing on a wallet that already exists', async () => {
    const user = await makeUser();
    const before = await period(2905);
    await prisma.wallet.create({
      data: { userId: user.id, periodId: before, earnedBalance: 500 },
    });

    const after = await period(2906);
    await grantFor(service(), user.id, after, 500);
    // They spend at the café.
    await prisma.wallet.update({
      where: { userId_periodId: { userId: user.id, periodId: after } },
      data: { earnedBalance: 100 },
    });
    // A second run in the same period must not restore the pre-spend figure.
    await grantFor(service(), user.id, after, 500);

    const wallet = await prisma.wallet.findUniqueOrThrow({
      where: { userId_periodId: { userId: user.id, periodId: after } },
    });
    expect(wallet.earnedBalance).toBe(100);
  });

  /**
   * Carried from the most recent EXISTING wallet, not from "last month".
   * Somebody suspended for a period, or a deployment that skipped a rollover,
   * leaves a gap — and the balance belongs to the person rather than to an
   * unbroken run of months.
   */
  it('carries across a gap', async () => {
    const user = await makeUser();
    const before = await period(2907);
    await prisma.wallet.create({
      data: { userId: user.id, periodId: before, earnedBalance: 250 },
    });

    // Two periods they were never granted in, so they have no wallet for either.
    await period(2908);
    await period(2909);
    const later = await period(2910);
    await grantFor(service(), user.id, later, 500);

    const wallet = await prisma.wallet.findUniqueOrThrow({
      where: { userId_periodId: { userId: user.id, periodId: later } },
    });
    expect(wallet.earnedBalance).toBe(250);
  });
});
