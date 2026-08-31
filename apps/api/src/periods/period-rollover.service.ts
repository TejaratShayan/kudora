/**
 * Opening an allowance period and granting everybody their month.
 *
 * ── This did not exist ───────────────────────────────────────────────────────
 *
 * `PERIOD_ROLLOVER_CRON` has been in the environment schema and the ConfigMap
 * since the beginning, documented as the monthly rollover. Nothing read it.
 * `prisma/seed.ts` was the only thing in the repository that ever created an
 * `AllowancePeriod` or a `Wallet`, and the seed is a development fixture that
 * also invents demo people — so on a real deployment no period was ever open,
 * no wallet ever existed, `GET /me` returned `wallet: null` for everyone, and
 * nobody could give anything. Waiting for the first of the month would not have
 * helped: there was no code to wait for.
 *
 * ── What a run does ──────────────────────────────────────────────────────────
 *
 * Opens the period for the CURRENT Jalali month if it is not open already,
 * closes any older period still marked open, and grants every active person
 * their allowance — resolved per user, so department and role tiers apply.
 *
 * ── Idempotence is the property that matters ─────────────────────────────────
 *
 * A grant is money. This runs on a cron, can be triggered by an administrator,
 * and may be retried by the job worker after a lease expires, so "twice" is an
 * ordinary occurrence rather than an edge case. Every grant is keyed on
 * (user, period) in the ledger and skipped if that row exists, and the wallet is
 * locked FOR UPDATE before its balance is read — the same shape
 * `grantProratedAllowance` already uses for joiners.
 *
 * ── A mid-month first run grants the FULL amount ─────────────────────────────
 *
 * Not prorated. Proration answers "how much of this month did you get", and it
 * is right for somebody who joined on the 20th. Everybody here has been present
 * all month; it is the PROGRAMME that started late. Halving the first month
 * would be charging people for the company's deployment schedule, and the
 * allowance expires at period close either way.
 */
import { Injectable, Logger } from '@nestjs/common';
import { AUDIT_ACTIONS } from '@kudora/shared';

import { AppConfigService } from '../config/config.service.js';
import { AuditService } from '../audit/audit.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { currentPeriodKey, jalaliMonthBounds } from '../common/time/company-time.js';
import { Prisma } from '../generated/prisma/client.js';

export interface RolloverSummary {
  readonly periodId: string;
  readonly year: number;
  readonly month: number;
  readonly opened: boolean;
  readonly closedPrevious: number;
  readonly granted: number;
  readonly alreadyGranted: number;
  readonly totalKudos: number;
}

@Injectable()
export class PeriodRolloverService {
  private readonly logger = new Logger(PeriodRolloverService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly config: AppConfigService,
  ) {}

  /**
   * Under an advisory lock, so two replicas firing the same cron minute cannot
   * both grant. Returns null when another process holds it — not a failure, and
   * reporting it as one would retry work that has already been done.
   */
  async run(actorId: string | null = null): Promise<RolloverSummary | null> {
    return this.prisma.withAdvisoryLock('period-rollover', () => this.execute(actorId));
  }

  private async execute(actorId: string | null): Promise<RolloverSummary> {
    const timezone = this.config.company.timezone;
    const now = new Date();
    const { year, month } = currentPeriodKey(now, timezone);
    const { opensAt, closesAt } = jalaliMonthBounds(year, month, timezone);

    // The company default, recorded ON the period so a later change to the
    // setting does not silently rewrite what this month was worth.
    const defaultAmount = await this.settings.monthlyAllowanceDefault();

    const existing = await this.prisma.db.allowancePeriod.findUnique({
      where: { year_month: { year, month } },
      select: { id: true, status: true },
    });

    const period =
      existing ??
      (await this.prisma.db.allowancePeriod.create({
        data: {
          year,
          month,
          defaultAmount,
          opensAt,
          closesAt,
          status: 'OPEN',
          // Keyed by string: `allowance.rollover` has a registry entry but no
          // SETTING_KEYS constant, and inventing one here would put the same key
          // in two places.
          rollover: await this.settings.getBoolean('allowance.rollover', false),
        },
        select: { id: true, status: true },
      }));

    // A period that exists but was closed early, or one created before this ran.
    if (period.status !== 'OPEN') {
      await this.prisma.db.allowancePeriod.update({
        where: { id: period.id },
        data: { status: 'OPEN', closedAt: null },
      });
    }

    /*
     * Close anything ELSE still open. Two open periods would make
     * `findFirst({ where: { status: 'OPEN' } })` — which is how the rest of the
     * product finds "the" period — return whichever the planner happened to
     * reach first, and a wallet would be created against one while a send read
     * the other.
     */
    const closed = await this.prisma.db.allowancePeriod.updateMany({
      where: { status: 'OPEN', id: { not: period.id } },
      data: { status: 'CLOSED', closedAt: now },
    });

    const people = await this.prisma.db.user.findMany({
      where: { isActive: true, suspendedAt: null, isServiceAccount: false },
      select: { id: true, departmentId: true, departmentIdOverride: true, roles: true },
    });

    let granted = 0;
    let alreadyGranted = 0;
    let totalKudos = 0;

    for (const person of people) {
      const amount = await this.settings.allowanceFor({
        userId: person.id,
        // The correction wins here as everywhere: a person moved to Finance by
        // HR should get Finance's allowance, not the one AD's stale value implies.
        departmentId: person.departmentIdOverride ?? person.departmentId,
        roles: person.roles,
      });
      if (amount <= 0) continue;

      const result = await this.grant(person.id, period.id, amount);
      if (result === 'granted') {
        granted += 1;
        totalKudos += amount;
      } else {
        alreadyGranted += 1;
      }
    }

    const summary: RolloverSummary = {
      periodId: period.id,
      year,
      month,
      opened: existing === null,
      closedPrevious: closed.count,
      granted,
      alreadyGranted,
      totalKudos,
    };

    await this.audit.record({
      action: AUDIT_ACTIONS.periodOpened,
      entityType: 'AllowancePeriod',
      entityId: period.id,
      actorId,
      after: { ...summary },
    });

    this.logger.log(summary, 'Allowance period rolled over');
    return summary;
  }

  /** One person's grant, idempotent on (user, period). */
  private async grant(
    userId: string,
    periodId: string,
    amount: number,
  ): Promise<'granted' | 'already'> {
    return this.prisma.db.$transaction(async (tx) => {
      await tx.wallet.upsert({
        where: { userId_periodId: { userId, periodId } },
        update: {},
        create: { userId, periodId },
      });

      // Locked before the balance is read: the entry records
      // `balanceAfter = current + amount`, and that arithmetic must be done
      // against a number nobody else can move underneath it.
      await tx.$queryRaw(Prisma.sql`
        SELECT "id" FROM "Wallet"
        WHERE "userId" = ${userId}::uuid AND "periodId" = ${periodId}::uuid
        FOR UPDATE
      `);

      const already = await tx.ledgerEntry.findFirst({
        where: { userId, type: 'MONTHLY_GRANT', refType: 'AllowancePeriod', refId: periodId },
        select: { id: true },
      });
      if (already !== null) return 'already';

      const wallet = await tx.wallet.findUniqueOrThrow({
        where: { userId_periodId: { userId, periodId } },
        select: { givingBalance: true },
      });

      await tx.ledgerEntry.create({
        data: {
          userId,
          wallet: 'GIVING',
          type: 'MONTHLY_GRANT',
          delta: amount,
          balanceAfter: wallet.givingBalance + amount,
          refType: 'AllowancePeriod',
          refId: periodId,
          periodId,
          reason: 'Monthly allowance',
        },
      });

      await tx.wallet.update({
        where: { userId_periodId: { userId, periodId } },
        data: { givingBalance: { increment: amount }, version: { increment: 1 } },
      });

      return 'granted';
    });
  }
}
