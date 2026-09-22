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
  /** People whose effective allowance rose after they were already granted. */
  readonly toppedUp: number;
  /** People granted MORE than they are now entitled to. Never clawed back. */
  readonly overGranted: number;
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
    let toppedUp = 0;
    let overGranted = 0;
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
      if (result.outcome === 'granted') {
        granted += 1;
        totalKudos += result.delta;
      } else if (result.outcome === 'topped-up') {
        toppedUp += 1;
        totalKudos += result.delta;
      } else {
        alreadyGranted += 1;
        if (result.outcome === 'over-granted' || result.outcome === 'needs-attention') {
          overGranted += 1;
        }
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
      toppedUp,
      overGranted,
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

  /**
   * One person's grant for a period, brought to the right TOTAL.
   *
   * Not simply "skip if a row exists". A grant that has already been made can be
   * the WRONG SIZE — an allowance rule written after the rollover ran, or a
   * department that only got linked to the person by a later sync. The first
   * version skipped anybody with a grant row, so the fix for "Management should
   * be 1000 and everyone got 500" was to edit the ledger by hand, which is the
   * one thing an append-only ledger exists to prevent.
   *
   * So this compares what they HAVE been granted for this period against what
   * they are entitled to now, and posts the difference.
   *
   * A shortfall is topped up. A surplus is NOT clawed back: the coins may
   * already have been given away, and reversing a grant somebody has spent would
   * put the wallet behind the ledger or refuse a send that was legitimate when it
   * was made. It is counted and reported instead, because an administrator who
   * lowered an allowance should be told it did not apply retroactively rather
   * than discover it next month.
   */
  private async grant(
    userId: string,
    periodId: string,
    amount: number,
  ): Promise<{
    outcome: 'granted' | 'topped-up' | 'unchanged' | 'over-granted' | 'needs-attention';
    delta: number;
  }> {
    return this.prisma.db.$transaction(async (tx) => {
      /*
       * ── EARNED COINS CROSS THE BOUNDARY, GIVING DOES NOT ────────────────────
       *
       * `Wallet` is keyed on (user, period), so a new period means a new row —
       * and a new row starts at zero. Giving SHOULD start at zero: the allowance
       * is monthly and expires, which is the whole point of the countdown on the
       * balances card. Earned should not: the schema says in as many words that
       * it never expires, and the café is where it is spent whenever somebody
       * chooses to.
       *
       * Nothing carried it. On the first of the next Jalali month everybody's
       * earned balance would have silently become zero — including any open
       * redemption hold, which would have left a voucher reserved against coins
       * the wallet no longer admitted to having.
       *
       * Carried from the most recent EXISTING wallet rather than from "last
       * month": somebody suspended for a period, or a deployment that skipped a
       * rollover, has a gap, and the balance belongs to the person rather than
       * to an unbroken run of months.
       *
       * NO LEDGER ENTRY, deliberately. Nothing moved — the coins were credited
       * once, when they were received, and this is the same balance in a new
       * container. `balanceAfter` is an absolute running figure, so the next
       * entry reads the carried balance and stays correct. A reconciliation that
       * ever sums deltas WITHIN one period has to know this, which is why it is
       * written here rather than left to be inferred.
       */
      const previous = await tx.wallet.findFirst({
        where: { userId, periodId: { not: periodId } },
        orderBy: { period: { opensAt: 'desc' } },
        select: {
          earnedBalance: true,
          heldBalance: true,
          lifetimeGiven: true,
          lifetimeEarned: true,
        },
      });

      await tx.wallet.upsert({
        where: { userId_periodId: { userId, periodId } },
        // Never on update: a wallet that already exists has been spent from, and
        // re-seeding it would overwrite real movement with a stale figure.
        update: {},
        create: {
          userId,
          periodId,
          ...(previous === null
            ? {}
            : {
                earnedBalance: previous.earnedBalance,
                // An open hold outlives the month it was taken in.
                heldBalance: previous.heldBalance,
                lifetimeGiven: previous.lifetimeGiven,
                lifetimeEarned: previous.lifetimeEarned,
              }),
        },
      });

      // Locked before the balance is read: the entry records
      // `balanceAfter = current + amount`, and that arithmetic must be done
      // against a number nobody else can move underneath it.
      await tx.$queryRaw(Prisma.sql`
        SELECT "id" FROM "Wallet"
        WHERE "userId" = ${userId}::uuid AND "periodId" = ${periodId}::uuid
        FOR UPDATE
      `);

      /*
       * Both kinds of entry count toward what this person HAS for the period:
       * the grant itself and any correction posted against it.
       *
       * They are separate types because `LedgerEntry` carries a unique key on
       * (userId, type, refType, refId) — a database-level backstop against
       * paying the same grant twice, and a better guarantee than any check in
       * this file. That constraint also means at most ONE correction per period,
       * which is why a second one is reported rather than attempted.
       */
      const posted = await tx.ledgerEntry.findMany({
        where: {
          userId,
          type: { in: ['MONTHLY_GRANT', 'ADMIN_ADJUST'] },
          refType: 'AllowancePeriod',
          refId: periodId,
        },
        select: { type: true, delta: true },
      });
      const already = posted.reduce((sum, entry) => sum + entry.delta, 0);
      const corrected = posted.some((entry) => entry.type === 'ADMIN_ADJUST');

      if (already === amount) return { outcome: 'unchanged', delta: 0 };
      if (already > amount) return { outcome: 'over-granted', delta: 0 };
      if (corrected) {
        // A second correction cannot be posted against the same period. Saying so
        // beats throwing inside a loop that is paying everybody else.
        this.logger.warn(
          { userId, periodId, already, entitled: amount },
          'Allowance is short but this period has already been corrected once; adjust by hand',
        );
        return { outcome: 'needs-attention', delta: 0 };
      }

      const delta = amount - already;
      const isCorrection = already > 0;

      const wallet = await tx.wallet.findUniqueOrThrow({
        where: { userId_periodId: { userId, periodId } },
        select: { givingBalance: true },
      });

      await tx.ledgerEntry.create({
        data: {
          userId,
          wallet: 'GIVING',
          // ADMIN_ADJUST, not a second MONTHLY_GRANT: the unique key forbids one,
          // and a correction is honestly a different event from a monthly grant.
          type: isCorrection ? 'ADMIN_ADJUST' : 'MONTHLY_GRANT',
          delta,
          balanceAfter: wallet.givingBalance + delta,
          refType: 'AllowancePeriod',
          refId: periodId,
          periodId,
          // The reason distinguishes the two in the ledger, which is where
          // somebody will be reading it a month later.
          reason: isCorrection
            ? 'Allowance corrected — entitlement rose after the grant'
            : 'Monthly allowance',
        },
      });

      await tx.wallet.update({
        where: { userId_periodId: { userId, periodId } },
        data: { givingBalance: { increment: delta }, version: { increment: 1 } },
      });

      return { outcome: isCorrection ? 'topped-up' : 'granted', delta };
    });
  }
}
