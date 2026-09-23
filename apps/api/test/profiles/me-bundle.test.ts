import { CURRENT_RELEASE, fromJalali, toJalali } from '@kudora/shared';
import { describe, expect, it } from 'vitest';

import { MeController } from '../../src/profiles/me.controller.js';
import { SettingsService } from '../../src/settings/settings.service.js';
import { makePeriod, makeReward, makeUser, prisma } from '../setup/db.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import type { AppConfigService } from '../../src/config/config.service.js';
import type { Principal } from '../../src/auth/principal.service.js';

/**
 * `GET /me`, the app shell's first request.
 *
 * It did not exist. The web client had called `/me` since it was written and the
 * API served `/auth/me` — a narrower endpoint answering identity alone — so the
 * deployment 404'd on the very first authenticated call and the shell had no
 * wallet, no period and no rules to render with.
 *
 * These tests are about the BUNDLE: that each part is present, that the parts
 * come from the right place, and that the two states which are normal rather
 * than exceptional — no open period, no wallet yet — return data instead of
 * throwing.
 */

function controller() {
  const prismaService = { db: prisma } as unknown as PrismaService;
  return new MeController(
    prismaService,
    new SettingsService(prismaService),
    { company: { timezone: 'Asia/Tehran' } } as unknown as AppConfigService,
  );
}

const asPrincipal = (id: string, roles: string[] = ['EMPLOYEE']): Principal =>
  ({ user: { id, roles } }) as unknown as Principal;

describe('the /me bundle', () => {
  it('CARRIES EVERY PART THE SHELL NEEDS', async () => {
    const period = await makePeriod({ status: 'OPEN' });
    const user = await makeUser({ displayName: 'Shell User' });
    await prisma.wallet.create({
      data: { userId: user.id, periodId: period.id, givingBalance: 340, earnedBalance: 120 },
    });

    const bundle = await controller().me(asPrincipal(user.id));

    expect(bundle.user.displayName).toBe('Shell User');
    expect(bundle.wallet?.givingBalance).toBe(340);
    expect(bundle.period?.id).toBe(period.id);
    expect(bundle.unreadNotifications).toBe(0);
    // The compose box refuses a send outside these bounds, so an absent value
    // here is a box that either blocks everything or nothing.
    expect(bundle.settings.minAmount).toBeGreaterThan(0);
    expect(bundle.settings.maxAmount).toBeGreaterThan(bundle.settings.minAmount);
    expect(bundle.settings.messageMaxLength).toBeGreaterThan(bundle.settings.messageMinLength);
    expect(bundle.settings.maxTags).toBeGreaterThanOrEqual(bundle.settings.minTags);
  });

  it('SERVES THE ROLES THE PRINCIPAL RESOLVED, NOT THE RAW COLUMN', async () => {
    // PrincipalService resolves directory-group mappings and admin overrides on
    // top of the column. Reading the column here would show an admin as an
    // ordinary employee and hide the panels they are entitled to.
    const user = await makeUser({ roles: ['EMPLOYEE'] });
    const bundle = await controller().me(asPrincipal(user.id, ['EMPLOYEE', 'SUPER_ADMIN']));
    expect(bundle.user.roles).toEqual(['EMPLOYEE', 'SUPER_ADMIN']);
  });

  it('COUNTS ONLY UNREAD NOTIFICATIONS', async () => {
    const user = await makeUser();
    await prisma.notification.createMany({
      data: [
        { userId: user.id, type: 'RECOGNITION_RECEIVED', payload: {}, readAt: null },
        { userId: user.id, type: 'RECOGNITION_RECEIVED', payload: {}, readAt: null },
        { userId: user.id, type: 'BADGE_AWARDED', payload: {}, readAt: new Date() },
      ],
    });

    const bundle = await controller().me(asPrincipal(user.id));
    expect(bundle.unreadNotifications).toBe(2);
  });

  it('RETURNS A BUNDLE WITH NO WALLET RATHER THAN CREATING ONE', async () => {
    /*
     * A GET must not write. The wallet appears when the period grant runs or on
     * the first coin movement; somebody who opens the app before either has
     * simply not been granted yet, and inventing a row here would put an empty
     * wallet in the ledger's way.
     */
    await makePeriod({ status: 'OPEN' });
    const user = await makeUser();

    const bundle = await controller().me(asPrincipal(user.id));

    expect(bundle.wallet).toBeNull();
    expect(bundle.period).not.toBeNull();
    expect(await prisma.wallet.count({ where: { userId: user.id } })).toBe(0);
  });

  it('STILL ANSWERS WHEN NO PERIOD IS OPEN', async () => {
    // Between periods is a normal state, not an error. Throwing here would make
    // the whole application unopenable for the minutes the rollover takes.
    await makePeriod({ status: 'CLOSED' });
    const user = await makeUser();

    const bundle = await controller().me(asPrincipal(user.id));

    expect(bundle.period).toBeNull();
    expect(bundle.wallet).toBeNull();
    expect(bundle.user.id).toBe(user.id);
    expect(bundle.settings.minAmount).toBeGreaterThan(0);
  });

  it('PREFERS THE ADMIN-CORRECTED DATES OVER THE DIRECTORY ONES', async () => {
    const user = await makeUser();
    const corrected = new Date('1994-06-02T12:00:00.000Z');
    await prisma.user.update({
      where: { id: user.id },
      data: { birthdayOverride: corrected, birthdaySource: 'ADMIN' },
    });

    const bundle = await controller().me(asPrincipal(user.id));
    /*
     * Compared as a CALENDAR DAY, not an instant. The column is `@db.Date`, so
     * Postgres drops the time and midday-UTC comes back as midnight — writing
     * the assertion against the full timestamp tests the column's storage
     * precision rather than the precedence this test is about.
     *
     * Same precedence the profile and celebrations screens use; disagreeing
     * here would show one birthday on the profile and another in the shell.
     */
    expect(bundle.user.birthday?.toISOString().slice(0, 10)).toBe('1994-06-02');
  });
});

/**
 * "Given this month" read zero for anybody on a role or department rule.
 *
 * BalanceCard derived it as `max(period.defaultAmount, givingBalance) -
 * givingBalance`, using the period's default as a stand-in for the personal
 * allowance. Where the allowance is HIGHER than the default — every
 * administrator, every team lead — the max picks the current balance and the
 * subtraction is zero, forever, however much they had sent.
 *
 * The ledger has always known the real figure. `/me` now sends it.
 */
describe('the granted amount', () => {
  it('is the sum of what was actually granted, not the period default', async () => {
    const user = await makeUser();
    const period = await makePeriod({ status: 'OPEN' });
    await prisma.wallet.create({
      data: { userId: user.id, periodId: period.id, givingBalance: 800 },
    });
    await prisma.ledgerEntry.create({
      data: {
        userId: user.id,
        wallet: 'GIVING',
        type: 'MONTHLY_GRANT',
        delta: 1000,
        balanceAfter: 1000,
        refType: 'AllowancePeriod',
        refId: period.id,
        periodId: period.id,
        reason: 'Monthly allowance',
      },
    });

    const bundle = await controller().me(asPrincipal(user.id));

    // 1000 granted, 800 left — "given this month" is 200, not 0.
    expect(bundle.wallet?.granted).toBe(1000);
  });

  it('includes a correction, because a corrected allowance is still granted', async () => {
    const user = await makeUser();
    const period = await makePeriod({ status: 'OPEN' });
    await prisma.wallet.create({
      data: { userId: user.id, periodId: period.id, givingBalance: 1000 },
    });
    for (const [type, delta] of [
      ['MONTHLY_GRANT', 500],
      ['ADMIN_ADJUST', 500],
    ] as const) {
      await prisma.ledgerEntry.create({
        data: {
          userId: user.id,
          wallet: 'GIVING',
          type,
          delta,
          balanceAfter: delta,
          refType: 'AllowancePeriod',
          refId: period.id,
          periodId: period.id,
          reason: 'Monthly allowance',
        },
      });
    }

    const bundle = await controller().me(asPrincipal(user.id));
    expect(bundle.wallet?.granted).toBe(1000);
  });
});

/**
 * The "what's new" dialog, and the three rules that keep it from being a
 * nuisance.
 */
describe('release notes', () => {
  it('are offered to somebody who has not seen this release', async () => {
    const user = await makeUser();
    // `seenReleaseVersion` is null for anybody who existed before the column.
    const bundle = await controller().me(asPrincipal(user.id));

    expect(bundle.showReleaseNotes).toBe(true);
  });

  it('are NOT offered again once dismissed', async () => {
    const user = await makeUser();
    await controller().seenRelease(asPrincipal(user.id));

    expect((await controller().me(asPrincipal(user.id))).showReleaseNotes).toBe(false);
  });

  it('survive a new browser, because the record is on the person', async () => {
    const user = await makeUser();
    await controller().seenRelease(asPrincipal(user.id));

    // Nothing here is browser state: a second device asks the same server and
    // gets the same answer, which is the whole reason this is not localStorage.
    const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row.seenReleaseVersion).toBe(CURRENT_RELEASE);
  });

  it('dismissing twice is a no-op rather than an error', async () => {
    const user = await makeUser();
    await controller().seenRelease(asPrincipal(user.id));

    await expect(controller().seenRelease(asPrincipal(user.id))).resolves.toBeDefined();
  });

  /**
   * A brand-new account is stamped at provisioning, so a first sign-in is not
   * greeted by a list of things that changed before the person existed.
   */
  it('are not offered to an account created at this release', async () => {
    const user = await makeUser();
    await prisma.user.update({
      where: { id: user.id },
      data: { seenReleaseVersion: CURRENT_RELEASE },
    });

    expect((await controller().me(asPrincipal(user.id))).showReleaseNotes).toBe(false);
  });
});

/**
 * "Spent this year", computed where the redemptions are.
 *
 * The rewards page summed whatever `/redemptions/mine` returned: the latest
 * fifty requests, with no date bound. Under a heading saying "this year" it
 * showed all-time spending — and for anybody past fifty requests, not even that.
 */
describe('spent this year', () => {
  async function redeemed(
    userId: string,
    cost: number,
    createdAt: Date,
    status: 'REQUESTED' | 'APPROVED' | 'FULFILLED' | 'REJECTED' | 'CANCELLED' = 'FULFILLED',
  ): Promise<void> {
    const reward = await makeReward({ cost });
    await prisma.redemption.create({
      data: { userId, rewardId: reward.id, cost, status, createdAt, quarterKey: '2026-Q3' },
    });
  }

  async function spent(userId: string): Promise<number | undefined> {
    const period = await makePeriod({ status: 'OPEN' });
    await prisma.wallet.upsert({
      where: { userId_periodId: { userId, periodId: period.id } },
      create: { userId, periodId: period.id },
      update: {},
    });
    const bundle = await controller().me(asPrincipal(userId));
    return (bundle.wallet as { spentThisYear?: number } | null)?.spentThisYear;
  }

  const thisYear = toJalali(new Date()).year;

  it('COUNTS ONLY THIS JALALI YEAR — last year\u2019s spending is not this year\u2019s', async () => {
    const user = await makeUser();
    await redeemed(user.id, 45, fromJalali({ year: thisYear, month: 1, day: 5 }));
    await redeemed(user.id, 300, fromJalali({ year: thisYear - 1, month: 12, day: 20 }));

    expect(await spent(user.id)).toBe(45);
  });

  it('starts the year at Nowruz, not on 1 January', async () => {
    const user = await makeUser();
    // 1 Farvardin is in; the last day of Esfand before it is not — and both can
    // fall in the same Gregorian year, which is the whole point.
    await redeemed(user.id, 20, fromJalali({ year: thisYear, month: 1, day: 1 }));
    await redeemed(user.id, 500, fromJalali({ year: thisYear - 1, month: 12, day: 29 }));

    expect(await spent(user.id)).toBe(20);
  });

  it('leaves out rejected and withdrawn requests, whose coins came back', async () => {
    const user = await makeUser();
    const inYear = fromJalali({ year: thisYear, month: 2, day: 10 });
    await redeemed(user.id, 60, inYear, 'FULFILLED');
    await redeemed(user.id, 40, inYear, 'REQUESTED');
    await redeemed(user.id, 999, inYear, 'REJECTED');
    await redeemed(user.id, 888, inYear, 'CANCELLED');

    // Waiting counts: the hold has already left the balance.
    expect(await spent(user.id)).toBe(100);
  });

  it('COUNTS PAST FIFTY — the old sum stopped at the endpoint\u2019s page size', async () => {
    const user = await makeUser();
    const inYear = fromJalali({ year: thisYear, month: 3, day: 1 });
    for (let i = 0; i < 55; i++) await redeemed(user.id, 10, inYear);

    expect(await spent(user.id)).toBe(550);
  });
});
