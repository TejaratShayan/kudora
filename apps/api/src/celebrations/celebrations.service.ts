import { Injectable, Logger } from '@nestjs/common';

import {
  anniversaryGrantAmount,
  anniversaryPeriodKey,
  birthdayGrantAmount,
  birthdayPeriodKey,
  effectiveDate,
  isAnniversaryOn,
  isBirthdayOn,
  localCalendarDate,
  yearsOfServiceOn,
} from '@kudora/shared';

import { AppConfigService } from '../config/config.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { ensureWallet } from '../wallets/ensure-wallet.js';
import { Prisma } from '../generated/prisma/client.js';
import type { SystemGrantKind } from '../generated/prisma/enums.js';

export interface CelebrationOutcome {
  userId: string;
  kind: SystemGrantKind;
  periodKey: string;
  amount: number;
  yearsOfService: number | null;
  /** False when a grant for this (user, kind, period) already existed. */
  granted: boolean;
}

export interface CelebrationRunSummary {
  runFor: string; // local calendar date, company timezone
  birthdays: number;
  anniversaries: number;
  granted: number;
  skippedAlreadyPaid: number;
  kudosCreated: number;
}

/**
 * Company-funded celebration grants (feature 7).
 *
 * This is the first code path that CREATES Kudos rather than moving them, so it is
 * built defensively:
 *
 *  - **Idempotency is enforced by the database, not by this service.** It does not
 *    ask "have I already paid this person?" and then act on the answer — that check
 *    is a race. It inserts a `SystemGrant` row and lets
 *    `@@unique([userId, kind, periodKey])` reject the duplicate. A crash mid-run, a
 *    double-firing cron, a manual re-run and two racing workers all converge on the
 *    same result: exactly one payment.
 *  - **Grants credit the EARNED wallet.** The giving allowance is spend-only and
 *    expires monthly, so paying a birthday gift into it could silently evaporate.
 *    Crediting earned also keeps the anti-trading cap intact — a grant must never
 *    become giving power.
 *  - **"Today" is a calendar date in company time**, never a UTC instant. The
 *    database runs in UTC on purpose; a +03:30 offset already caused one real bug in
 *    this codebase.
 */
@Injectable()
export class CelebrationsService {
  private readonly logger = new Logger(CelebrationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly config: AppConfigService,
  ) {}

  /**
   * Everyone celebrating on `instant`, in company time.
   *
   * Reads effective dates (admin override wins over directory), so a corrected
   * birthday takes effect immediately and is never reverted by the nightly sync.
   */
  async findCelebrantsOn(instant: Date): Promise<{
    birthdays: { userId: string; showBirthday: boolean }[];
    anniversaries: { userId: string; years: number }[];
  }> {
    const tz = this.config.company.timezone;

    // Deliberately loads active users rather than filtering in SQL: the effective
    // date is a COALESCE across two columns and the leap-year rule is not expressible
    // as an index-friendly predicate. At 72 employees this is trivial; if it ever
    // matters, the fix is a generated month/day column, not a clever query.
    const users = await this.prisma.db.user.findMany({
      // Service accounts are excluded here rather than at the announcement layer,
      // so the grant job and the wall agree: a counter device is neither paid nor
      // congratulated. Backed by the `User_people_only_idx` partial index.
      where: { isActive: true, isServiceAccount: false },
      select: {
        id: true,
        birthday: true,
        birthdayOverride: true,
        joinedAt: true,
        joinedAtOverride: true,
        showBirthday: true,
      },
    });

    const birthdays: { userId: string; showBirthday: boolean }[] = [];
    const anniversaries: { userId: string; years: number }[] = [];

    for (const u of users) {
      const birthday = effectiveDate(u.birthday, u.birthdayOverride);
      if (isBirthdayOn(birthday, instant, tz)) {
        birthdays.push({ userId: u.id, showBirthday: u.showBirthday });
      }

      const joined = effectiveDate(u.joinedAt, u.joinedAtOverride);
      if (isAnniversaryOn(joined, instant, tz)) {
        anniversaries.push({ userId: u.id, years: yearsOfServiceOn(joined, instant, tz) });
      }
    }

    return { birthdays, anniversaries };
  }

  /**
   * What the wall shows: today, plus the next few days.
   *
   * UPCOMING IS PART OF THE FEATURE, not a nicety. At 72 employees a birthday falls
   * on roughly one day in five, so a today-only rail reads "Nobody today" most of
   * the week and becomes furniture people stop seeing. "Nima's tenth anniversary is
   * on Thursday" is also the version that actually prompts anyone to write
   * something, which is the point of putting it beside the composer.
   *
   * `showBirthday: false` removes a person from the birthday list entirely — for
   * everyone, including themselves. The opt-out is about not being announced, and a
   * card that only they can see is still a card they asked not to have. Their grant
   * is paid regardless; that is `runFor`'s business, not this method's.
   *
   * Anniversaries are not opt-outable. A start date is a work fact, and the brief
   * treats it as one.
   */
  async upcomingFrom(
    instant: Date,
    days: number,
  ): Promise<
    {
      date: string;
      birthdays: { userId: string }[];
      anniversaries: { userId: string; years: number }[];
    }[]
  > {
    const tz = this.config.company.timezone;
    const out: {
      date: string;
      birthdays: { userId: string }[];
      anniversaries: { userId: string; years: number }[];
    }[] = [];

    for (let offset = 0; offset < days; offset++) {
      // Stepping by whole days from the instant, then re-deriving the calendar date
      // in company time — rather than incrementing a local y/m/d, which would have
      // to reimplement month lengths and DST for a zone that may have it.
      const at = new Date(instant.getTime() + offset * 24 * 3600_000);
      const local = localCalendarDate(at, tz);
      const date = `${local.year}-${String(local.month).padStart(2, '0')}-${String(local.day).padStart(2, '0')}`;

      const { birthdays, anniversaries } = await this.findCelebrantsOn(at);

      out.push({
        birthdays: birthdays.filter((b) => b.showBirthday).map((b) => ({ userId: b.userId })),
        anniversaries,
        date,
      });
    }

    return out;
  }

  /**
   * Runs the celebration grants for `instant`. Safe to call repeatedly.
   *
   * Returns a summary rather than throwing on individual failures: one user with a
   * corrupt record must not stop the other 71 from being paid.
   */
  async runFor(instant: Date = new Date()): Promise<CelebrationRunSummary> {
    const tz = this.config.company.timezone;
    const local = localCalendarDate(instant, tz);
    const runFor = `${local.year}-${String(local.month).padStart(2, '0')}-${String(local.day).padStart(2, '0')}`;

    const enabled = await this.settings.getBoolean('celebration.enabled', true);
    if (!enabled) {
      this.logger.log({ runFor }, 'Celebrations disabled by settings; nothing granted');
      return { runFor, birthdays: 0, anniversaries: 0, granted: 0, skippedAlreadyPaid: 0, kudosCreated: 0 };
    }

    const { birthdays, anniversaries } = await this.findCelebrantsOn(instant);

    const birthdayAmount = birthdayGrantAmount(
      await this.settings.getInt('celebration.birthdayGrantAmount', 100),
    );
    const anniversaryConfig = {
      baseAmount: await this.settings.getInt('celebration.anniversaryBaseAmount', 100),
      perYearAmount: await this.settings.getInt('celebration.anniversaryPerYearAmount', 25),
      yearTable: await this.yearTable(),
    };

    let granted = 0;
    let skipped = 0;
    let kudos = 0;

    for (const b of birthdays) {
      const outcome = await this.grantOnce({
        userId: b.userId,
        kind: 'BIRTHDAY',
        periodKey: birthdayPeriodKey(instant, tz),
        amount: birthdayAmount,
        yearsOfService: null,
        configSnapshot: { birthdayGrantAmount: birthdayAmount },
        reason: 'Birthday gift from the company',
      });
      if (outcome.granted) {
        granted++;
        kudos += outcome.amount;
      } else skipped++;
    }

    for (const a of anniversaries) {
      const amount = anniversaryGrantAmount(a.years, anniversaryConfig);
      const outcome = await this.grantOnce({
        userId: a.userId,
        kind: 'ANNIVERSARY',
        periodKey: anniversaryPeriodKey(a.years),
        amount,
        yearsOfService: a.years,
        configSnapshot: anniversaryConfig,
        reason: `Work anniversary: ${a.years} year(s) of service`,
      });
      if (outcome.granted) {
        granted++;
        kudos += outcome.amount;
      } else skipped++;
    }

    const summary: CelebrationRunSummary = {
      runFor,
      birthdays: birthdays.length,
      anniversaries: anniversaries.length,
      granted,
      skippedAlreadyPaid: skipped,
      kudosCreated: kudos,
    };
    this.logger.log(summary, 'Celebration run complete');
    return summary;
  }

  /**
   * Pays one grant, at most once, ever.
   *
   * The `SystemGrant` insert is the gate: if a row already exists for this
   * (user, kind, periodKey) the unique constraint raises P2002 and we report
   * `granted: false` without touching a wallet. The check and the write are the same
   * statement, so there is no window between them for a second worker to slip into.
   */
  async grantOnce(input: {
    userId: string;
    kind: SystemGrantKind;
    periodKey: string;
    amount: number;
    yearsOfService: number | null;
    configSnapshot: Prisma.InputJsonValue;
    reason: string;
  }): Promise<CelebrationOutcome> {
    const base = {
      userId: input.userId,
      kind: input.kind,
      periodKey: input.periodKey,
      amount: input.amount,
      yearsOfService: input.yearsOfService,
      granted: false,
    } satisfies CelebrationOutcome;

    const period = await this.prisma.db.allowancePeriod.findFirst({
      where: { status: 'OPEN' },
      select: { id: true },
    });
    if (period === null) {
      this.logger.warn({ userId: input.userId }, 'No open allowance period; skipping grant');
      return base;
    }

    try {
      await this.prisma.db.$transaction(async (tx) => {
        // The gate. Duplicate (user, kind, period) raises here, before any coins move.
        const grant = await tx.systemGrant.create({
          data: {
            userId: input.userId,
            kind: input.kind,
            periodKey: input.periodKey,
            amount: input.amount,
            yearsOfService: input.yearsOfService,
            configSnapshot: input.configSnapshot,
          },
          select: { id: true },
        });

        // A zero-amount celebration is legitimate: admins may want the announcement
        // without the payment. The SystemGrant row still exists, so the announcement
        // is idempotent too, but there is nothing to post to the ledger.
        if (input.amount <= 0) return;

        await ensureWallet(tx, input.userId, period.id);

        /*
         * The balance is READ BY the locking statement, not before it.
         *
         * This used to read `earnedBalance` through the upsert and take the lock
         * afterwards, which is a read-then-lock: a recognition landing in between
         * moved the balance and `balanceAfter` recorded the figure from before it.
         * The wallet itself stayed correct — the update below is an increment — but
         * the ledger is the audit trail, and an audit trail that disagrees with the
         * balance it claims to explain is worse than none.
         */
        const [wallet] = await tx.$queryRaw<{ earnedBalance: number }[]>(Prisma.sql`
          SELECT "earnedBalance" FROM "Wallet"
          WHERE "userId" = ${input.userId}::uuid AND "periodId" = ${period.id}::uuid
          FOR UPDATE
        `);

        const entry = await tx.ledgerEntry.create({
          data: {
            userId: input.userId,
            wallet: 'EARNED',
            type: input.kind === 'BIRTHDAY' ? 'BIRTHDAY_GRANT' : 'ANNIVERSARY_GRANT',
            delta: input.amount,
            balanceAfter: (wallet?.earnedBalance ?? 0) + input.amount,
            refType: 'SystemGrant',
            refId: grant.id,
            periodId: period.id,
            reason: input.reason,
          },
          select: { id: true },
        });

        await tx.wallet.update({
          where: { userId_periodId: { userId: input.userId, periodId: period.id } },
          data: {
            earnedBalance: { increment: input.amount },
            lifetimeEarned: { increment: input.amount },
            version: { increment: 1 },
          },
        });

        await tx.systemGrant.update({
          where: { id: grant.id },
          data: { ledgerEntryId: entry.id },
        });

        await tx.notification.create({
          data: {
            userId: input.userId,
            type: input.kind === 'BIRTHDAY' ? 'BIRTHDAY' : 'ANNIVERSARY',
            payload: {
              amount: input.amount,
              yearsOfService: input.yearsOfService,
              reason: input.reason,
            },
          },
        });

        await tx.auditLog.create({
          data: {
            actorId: null, // system-initiated, not a person
            action: input.kind === 'BIRTHDAY' ? 'celebration.birthday_grant' : 'celebration.anniversary_grant',
            entityType: 'SystemGrant',
            entityId: grant.id,
            after: {
              userId: input.userId,
              amount: input.amount,
              periodKey: input.periodKey,
              yearsOfService: input.yearsOfService,
            },
          },
        });
      });

      return { ...base, granted: true };
    } catch (error) {
      if (isUniqueViolation(error)) {
        // Already paid for this period. This is the expected, healthy path on a
        // re-run — not an error.
        return base;
      }
      throw error;
    }
  }

  private async yearTable(): Promise<Record<string, number>> {
    // getRaw returns `undefined` for a missing key and may return `null` if an admin
    // stored one, so both are treated as "no table configured".
    const raw = await this.settings.getRaw('celebration.anniversaryYearTable');
    if (raw === null || raw === undefined || typeof raw !== 'object' || Array.isArray(raw)) {
      return {};
    }

    const table: Record<string, number> = {};
    for (const [year, amount] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof amount === 'number' && Number.isFinite(amount)) {
        table[year] = Math.max(0, Math.trunc(amount));
      }
    }
    return table;
  }
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  );
}
