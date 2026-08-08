import { beforeEach, describe, expect, it } from 'vitest';

import { anniversaryPeriodKey } from '@kudora/shared';

import { makePeriod, makeUser, prisma } from '../setup/db.js';

/**
 * Feature 7 — company-funded celebration grants.
 *
 * These are the first coin movements that CREATE Kudos rather than moving existing
 * ones, so the tests are about the guarantee rather than the happy path: a person is
 * paid at most once, no matter how the job is re-run, restarted or raced.
 *
 * The tests exercise the DATABASE guarantee directly (the SystemGrant unique
 * constraint and the ledger's own unique index), not the service's bookkeeping —
 * because the service deliberately does not do any bookkeeping. If these constraints
 * were ever dropped, the service would silently start double-paying.
 */
describe('celebration grants are paid at most once', () => {
  let userId: string;
  let periodId: string;

  beforeEach(async () => {
    const user = await makeUser();
    const period = await makePeriod();
    userId = user.id;
    periodId = period.id;
    await prisma.wallet.create({ data: { userId, periodId } });
  });

  /** The service's core move: insert the grant row, then post the ledger entry. */
  async function grant(kind: 'BIRTHDAY' | 'ANNIVERSARY', periodKey: string, amount: number) {
    return prisma.$transaction(async (tx) => {
      const row = await tx.systemGrant.create({
        data: { userId, kind, periodKey, amount },
        select: { id: true },
      });
      const wallet = await tx.wallet.findUniqueOrThrow({
        where: { userId_periodId: { userId, periodId } },
        select: { earnedBalance: true },
      });
      await tx.ledgerEntry.create({
        data: {
          userId,
          wallet: 'EARNED',
          type: kind === 'BIRTHDAY' ? 'BIRTHDAY_GRANT' : 'ANNIVERSARY_GRANT',
          delta: amount,
          balanceAfter: wallet.earnedBalance + amount,
          refType: 'SystemGrant',
          refId: row.id,
          periodId,
        },
      });
      await tx.wallet.update({
        where: { userId_periodId: { userId, periodId } },
        data: { earnedBalance: { increment: amount }, lifetimeEarned: { increment: amount } },
      });
      return row.id;
    });
  }

  it('pays a birthday grant once', async () => {
    await grant('BIRTHDAY', '2026', 100);
    const wallet = await prisma.wallet.findUniqueOrThrow({
      where: { userId_periodId: { userId, periodId } },
    });
    expect(wallet.earnedBalance).toBe(100);
  });

  it('REFUSES a second birthday grant in the same year — the double-pay guard', async () => {
    await grant('BIRTHDAY', '2026', 100);
    await expect(grant('BIRTHDAY', '2026', 100)).rejects.toThrow();

    const wallet = await prisma.wallet.findUniqueOrThrow({
      where: { userId_periodId: { userId, periodId } },
    });
    // The critical assertion: the failed retry moved no coins.
    expect(wallet.earnedBalance).toBe(100);
    expect(await prisma.systemGrant.count({ where: { userId } })).toBe(1);
  });

  it('allows the same person a birthday grant in a different year', async () => {
    await grant('BIRTHDAY', '2026', 100);
    await grant('BIRTHDAY', '2027', 100);
    expect(await prisma.systemGrant.count({ where: { userId, kind: 'BIRTHDAY' } })).toBe(2);
  });

  it('keeps birthday and anniversary grants independent in the same year', async () => {
    await grant('BIRTHDAY', '2026', 100);
    await grant('ANNIVERSARY', anniversaryPeriodKey(5), 1000);
    const wallet = await prisma.wallet.findUniqueOrThrow({
      where: { userId_periodId: { userId, periodId } },
    });
    expect(wallet.earnedBalance).toBe(1100);
  });

  it('keys anniversaries by milestone, so year 5 and year 6 never collide', async () => {
    await grant('ANNIVERSARY', anniversaryPeriodKey(5), 1000);
    await grant('ANNIVERSARY', anniversaryPeriodKey(6), 250);
    expect(await prisma.systemGrant.count({ where: { userId, kind: 'ANNIVERSARY' } })).toBe(2);
    // ...but the same milestone twice is refused, even years apart. This is why the
    // key is the milestone and not the calendar year: correcting someone's start
    // date must not re-pay a milestone they already received.
    await expect(grant('ANNIVERSARY', anniversaryPeriodKey(5), 1000)).rejects.toThrow();
  });

  it('survives two workers racing on the same grant — only one wins', async () => {
    const results = await Promise.allSettled([
      grant('BIRTHDAY', '2026', 100),
      grant('BIRTHDAY', '2026', 100),
    ]);

    const won = results.filter((r) => r.status === 'fulfilled').length;
    expect(won).toBe(1);

    const wallet = await prisma.wallet.findUniqueOrThrow({
      where: { userId_periodId: { userId, periodId } },
    });
    expect(wallet.earnedBalance).toBe(100);
  });

  it('never lets a grant reach the GIVING wallet', async () => {
    await grant('BIRTHDAY', '2026', 100);
    const giving = await prisma.ledgerEntry.findMany({
      where: { userId, type: { in: ['BIRTHDAY_GRANT', 'ANNIVERSARY_GRANT'] }, wallet: 'GIVING' },
    });
    // A grant landing in the giving allowance would expire at month end AND could be
    // re-gifted, which would hand anyone a way around the anti-trading cap.
    expect(giving).toHaveLength(0);
  });

  it('leaves the wallet exactly equal to the ledger after a grant', async () => {
    await grant('BIRTHDAY', '2026', 100);
    await grant('ANNIVERSARY', anniversaryPeriodKey(3), 175);

    const sum = await prisma.ledgerEntry.aggregate({
      _sum: { delta: true },
      where: { userId, wallet: 'EARNED' },
    });
    const wallet = await prisma.wallet.findUniqueOrThrow({
      where: { userId_periodId: { userId, periodId } },
    });
    expect(wallet.earnedBalance).toBe(sum._sum.delta ?? 0);
  });

  it('records balanceAfter as real arithmetic, not an invented number', async () => {
    await grant('BIRTHDAY', '2026', 100);
    await grant('ANNIVERSARY', anniversaryPeriodKey(2), 150);

    const entries = await prisma.ledgerEntry.findMany({
      where: { userId, wallet: 'EARNED' },
      orderBy: { createdAt: 'asc' },
      select: { delta: true, balanceAfter: true },
    });

    let running = 0;
    for (const e of entries) {
      running += e.delta;
      expect(e.balanceAfter).toBe(running);
    }
  });

  it('ties every grant to its ledger entry through refId', async () => {
    const grantId = await grant('BIRTHDAY', '2026', 100);
    const entry = await prisma.ledgerEntry.findFirstOrThrow({
      where: { userId, type: 'BIRTHDAY_GRANT' },
    });
    // Auditability: "why does this person have 100 more Kudos" must be answerable
    // from the ledger alone.
    expect(entry.refType).toBe('SystemGrant');
    expect(entry.refId).toBe(grantId);
  });

  it('is still append-only for grant entries', async () => {
    await grant('BIRTHDAY', '2026', 100);
    const entry = await prisma.ledgerEntry.findFirstOrThrow({ where: { userId } });
    await expect(
      prisma.ledgerEntry.update({ where: { id: entry.id }, data: { delta: 99_999 } }),
    ).rejects.toThrow(/append-only/);
  });
});

describe('a zero-amount celebration is announced but not paid', () => {
  it('records the grant so the announcement is idempotent, with no ledger entry', async () => {
    const user = await makeUser();
    const period = await makePeriod();
    await prisma.wallet.create({ data: { userId: user.id, periodId: period.id } });

    await prisma.systemGrant.create({
      data: { userId: user.id, kind: 'BIRTHDAY', periodKey: '2026', amount: 0 },
    });

    // Admins may want the celebration without the payment. The row still blocks a
    // second announcement; the ledger stays untouched because no coins moved.
    expect(await prisma.systemGrant.count({ where: { userId: user.id } })).toBe(1);
    expect(await prisma.ledgerEntry.count({ where: { userId: user.id } })).toBe(0);

    await expect(
      prisma.systemGrant.create({
        data: { userId: user.id, kind: 'BIRTHDAY', periodKey: '2026', amount: 0 },
      }),
    ).rejects.toThrow();
  });
});
