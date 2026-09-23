/**
 * Runtime business rules, read from the `Setting` table.
 *
 * THE RULE THIS SERVICE EXISTS TO ENFORCE: no request path may read the constants
 * in `@kudora/shared` directly. Those are bootstrap defaults that the seed writes
 * into `Setting` once; after that the admin panel is authoritative. Code that reads
 * `RECOGNITION_RULES.maxAmount` instead of `settings.getInt('recognition.maxAmount')`
 * means the admin changes a limit, sees it saved, and nothing happens — the worst
 * class of bug, because it looks like it worked.
 *
 * The shared constants ARE used here, but only as the last-resort fallback for a key
 * that is missing from the table entirely (a fresh database, a key added by a later
 * migration). That is a startup concern, not a business-rule read.
 */
import { Injectable, Logger } from '@nestjs/common';
import { ALLOWANCE_DEFAULTS, ANTI_TRADING_DEFAULTS, RECOGNITION_RULES } from '@kudora/shared';

import { PrismaService } from '../prisma/prisma.service.js';
import type { TransactionClient } from '../prisma/prisma.service.js';

/**
 * Fallbacks for keys not yet present in the table. Mirrors what the seed writes.
 * Not the source of truth — the absence of a key here is not an error, it just
 * means the caller must supply its own default.
 */
const BOOTSTRAP_FALLBACKS: Readonly<Record<string, unknown>> = {
  'allowance.monthlyAmount': ALLOWANCE_DEFAULTS.monthlyAmount,
  'allowance.rollover': ALLOWANCE_DEFAULTS.rollover,
  'recognition.minAmount': RECOGNITION_RULES.minAmount,
  'recognition.maxAmount': RECOGNITION_RULES.maxAmount,
  'recognition.maxPerDay': RECOGNITION_RULES.maxPerDay,
  'recognition.maxPerRecipientPerMonth': RECOGNITION_RULES.maxPerRecipientPerMonth,
  'antiTrading.pairSpendableCapPerSeason': ANTI_TRADING_DEFAULTS.pairSpendableCapPerSeason,
};

/**
 * Which tier decided someone's allowance.
 *
 * Surfaced to the admin UI so "why does this person get 700?" is answerable from the
 * screen rather than by reading the rule table and re-implementing the precedence in
 * your head — which is how the wrong rule gets deleted.
 */
export type AllowanceTier = 'USER' | 'ROLE_AND_DEPARTMENT' | 'ROLE' | 'DEPARTMENT' | 'DEFAULT';

export interface AllowanceResolution {
  readonly amount: number;
  readonly tier: AllowanceTier;
  /** The `UserAllowanceOverride` or `AllowanceRule` row that won. Null for DEFAULT. */
  readonly sourceId: string | null;
  /** Only a per-user override carries one, and there it is mandatory. */
  readonly reason: string | null;
}

/** Settings owned by this milestone. Others are read generically by key. */
/**
 * Least to most senior. Used to break a tie between two allowance rules that are
 * equally specific — see resolveAllowanceFor. Deliberately the same ordering as
 * the role-granting ladder in personnel-admin.controller.ts: one idea about
 * which role outranks which, not two that can drift apart.
 */
const ROLE_SENIORITY: readonly string[] = [
  'EMPLOYEE',
  'TEAM_LEAD',
  'CAFE_OPERATOR',
  'HR_ADMIN',
  'SUPER_ADMIN',
];

export const SETTING_KEYS = {
  allowanceMonthlyAmount: 'allowance.monthlyAmount',
  /** Below this many employees, the nightly sync refuses to deactivate anyone. */
  syncLeaverSafetyFloor: 'sync.leaverSafetyFloorRatio',
  /** Failed logins per username per window before the API starts rejecting. */
  loginMaxAttempts: 'auth.loginMaxAttemptsPerWindow',
  loginWindowSeconds: 'auth.loginWindowSeconds',
  /**
   * When an admin last cleared the send limits.
   *
   * Deliberately NOT in the settings registry: the registry is the allow-list for
   * values an admin types, and a timestamp nobody should hand-edit does not belong
   * in a form. It is written by the reset endpoint and read by the send path.
   */
  recognitionLimitsResetAt: 'recognition.limitsResetAt',
  /** Master switch for the per-pair spendable cap. */
  antiTradingEnabled: 'antiTrading.enabled',
  antiTradingPairCap: 'antiTrading.pairSpendableCapPerSeason',
  /** Supplier settlement — what a Kudo is worth in Toman, and the floor. */
  payoutEnabled: 'payout.enabled',
  payoutTomanPerKudo: 'payout.tomanPerKudo',
  payoutMinimumCoins: 'payout.minimumCoins',
} as const;

@Injectable()
export class SettingsService {
  private readonly logger = new Logger(SettingsService.name);

  /**
   * Process-local memo with a short TTL rather than a shared cache. Settings are
   * read on nearly every coin movement, and a 5-second staleness window on an
   * admin edit is a far better trade than a network round trip per read. An admin
   * write calls `invalidate()`, so the visible latency is normally zero.
   */
  private cache: { values: Map<string, unknown>; expiresAt: number } | null = null;
  private static readonly TTL_MS = 5_000;

  constructor(private readonly prisma: PrismaService) {}

  private async all(): Promise<Map<string, unknown>> {
    const now = Date.now();
    if (this.cache && this.cache.expiresAt > now) return this.cache.values;

    const rows = await this.prisma.db.setting.findMany({ select: { key: true, value: true } });
    const values = new Map<string, unknown>(rows.map((r) => [r.key, r.value as unknown]));
    this.cache = { values, expiresAt: now + SettingsService.TTL_MS };
    return values;
  }

  invalidate(): void {
    this.cache = null;
  }

  async getRaw(key: string): Promise<unknown> {
    const values = await this.all();
    if (values.has(key)) return values.get(key);
    if (key in BOOTSTRAP_FALLBACKS) {
      this.logger.warn({ key }, 'Setting missing from the database; using the bootstrap default');
      return BOOTSTRAP_FALLBACKS[key];
    }
    return undefined;
  }

  /**
   * Money and limits are always whole numbers. A non-integer in the table means an
   * admin typed something wrong; we fall back rather than let a float reach a coin
   * calculation, because a fractional Kudo is not representable anywhere else.
   */
  async getInt(key: string, fallback: number): Promise<number> {
    const value = await this.getRaw(key);
    if (typeof value === 'number' && Number.isInteger(value)) return value;
    if (typeof value === 'string' && /^-?\d+$/.test(value)) return Number(value);
    if (value !== undefined) {
      this.logger.warn({ key, value }, 'Setting is not an integer; using the fallback');
    }
    return fallback;
  }

  async getNumber(key: string, fallback: number): Promise<number> {
    const value = await this.getRaw(key);
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    return fallback;
  }

  async getBoolean(key: string, fallback: boolean): Promise<boolean> {
    const value = await this.getRaw(key);
    return typeof value === 'boolean' ? value : fallback;
  }

  /**
   * An instant stored as an ISO string, or null.
   *
   * Null for "never set" AND for anything unparseable, because the callers use
   * these to widen a window: a garbled value must fall back to the rule rather
   * than to `Invalid Date`, which compares false against everything and would
   * silently disable the limit it was meant to move.
   */
  async getInstant(key: string): Promise<Date | null> {
    const value = await this.getRaw(key);
    if (typeof value !== 'string') return null;
    const at = new Date(value);
    if (Number.isNaN(at.getTime())) {
      this.logger.warn({ key, value }, 'Setting is not a valid instant; ignoring it');
      return null;
    }
    return at;
  }

  /** The company-wide default. Per-department, per-role and per-user tiers override it. */
  async monthlyAllowanceDefault(): Promise<number> {
    return this.getInt(SETTING_KEYS.allowanceMonthlyAmount, ALLOWANCE_DEFAULTS.monthlyAmount);
  }

  /**
   * Effective allowance for one person, and WHY it is that number.
   *
   * Precedence, most specific first, per §5 of the brief:
   *
   *     user > (role + department) > role > department > company default
   *
   * Note the order of the middle two: a ROLE beats a DEPARTMENT. This is a
   * deliberate change from the original implementation, which scored department
   * higher — the brief states "user → role → department → global", and a role is the
   * better proxy for how much someone is expected to give. A rule naming both is
   * still the most specific of the three, which is why the score is additive rather
   * than a lookup.
   *
   * A rule matching neither department nor role is ignored rather than treated as a
   * wildcard, so an admin cannot set everybody's allowance to zero by saving an
   * empty form. The company default is a Setting, not a rule row.
   *
   * Returns the tier as well as the amount because the admin UI has to be able to
   * answer "why does this person get 700?" without the admin reverse-engineering the
   * rule table by hand — which is how the wrong rule gets deleted.
   */
  async resolveAllowanceFor(
    input: { userId?: string; departmentId: string | null; roles: readonly string[] },
    tx?: TransactionClient,
  ): Promise<AllowanceResolution> {
    const client = tx ?? this.prisma.db;

    // The user tier wins outright, so it is worth one indexed lookup before the
    // rule scan rather than after it.
    if (input.userId !== undefined) {
      const override = await client.userAllowanceOverride.findUnique({
        where: { userId: input.userId },
        select: { id: true, amount: true, reason: true },
      });
      if (override !== null) {
        return {
          amount: override.amount,
          tier: 'USER',
          sourceId: override.id,
          reason: override.reason,
        };
      }
    }

    const rules = await client.allowanceRule.findMany({
      where: { isActive: true },
      select: { id: true, departmentId: true, role: true, amount: true },
    });

    const matches = rules.filter(
      (r) =>
        (r.departmentId === null || r.departmentId === input.departmentId) &&
        (r.role === null || input.roles.includes(r.role)),
    );

    const score = (r: { departmentId: string | null; role: string | null }): number =>
      (r.role === null ? 0 : 2) + (r.departmentId === null ? 0 : 1);

    /*
     * ── THE TIE-BREAK, AND WHY IT IS NOT OPTIONAL ────────────────────────────
     *
     * Two role rules score identically. A person holds SEVERAL roles — everybody
     * holds EMPLOYEE, and an administrator holds EMPLOYEE and SUPER_ADMIN — so
     * with a rule per role, several match at the same specificity and the
     * reducer below used to keep whichever the database returned first. That is
     * row order: arbitrary, and it silently paid an administrator the EMPLOYEE
     * amount.
     *
     * Reported exactly that way: rules of 500/600/800/1000 for the four roles, a
     * user holding {EMPLOYEE, SUPER_ADMIN}, and a grant of 500.
     *
     * Seniority breaks it, using the SAME ladder the role grants use — EMPLOYEE
     * weakest, SUPER_ADMIN strongest. It has to be seniority rather than "the
     * largest amount", because an allowance is not always a reward: capping a
     * role BELOW the company default is a legitimate thing to configure, and a
     * highest-wins rule would make it impossible to express.
     *
     * EMPLOYEE being weakest is the load-bearing part. Everybody holds it, so a
     * rule on it is effectively a second company default; if it could win a tie,
     * no other role rule would ever apply to anyone.
     */
    const seniority = (role: string | null): number =>
      role === null ? -1 : ROLE_SENIORITY.indexOf(role);

    const better = (
      candidate: { departmentId: string | null; role: string | null },
      current: { departmentId: string | null; role: string | null },
    ): boolean => {
      const byScore = score(candidate) - score(current);
      if (byScore !== 0) return byScore > 0;
      return seniority(candidate.role) > seniority(current.role);
    };

    const best = matches.reduce<(typeof matches)[number] | null>(
      (acc, r) => (acc === null || better(r, acc) ? r : acc),
      null,
    );

    if (best !== null && score(best) > 0) {
      return {
        amount: best.amount,
        tier: best.role !== null && best.departmentId !== null
          ? 'ROLE_AND_DEPARTMENT'
          : best.role !== null
            ? 'ROLE'
            : 'DEPARTMENT',
        sourceId: best.id,
        reason: null,
      };
    }

    return {
      amount: await this.monthlyAllowanceDefault(),
      tier: 'DEFAULT',
      sourceId: null,
      reason: null,
    };
  }

  /** The amount alone, for the coin paths that do not care which tier won. */
  async allowanceFor(
    input: { userId?: string; departmentId: string | null; roles: readonly string[] },
    tx?: TransactionClient,
  ): Promise<number> {
    return (await this.resolveAllowanceFor(input, tx)).amount;
  }

  /** Admin write path. Invalidates immediately so the next read is not stale. */
  async set(key: string, value: unknown, updatedBy: string | null): Promise<void> {
    await this.prisma.db.setting.upsert({
      where: { key },
      // Same Prisma Json-input reason as AuditService: a setting value is genuinely
      // `unknown` (an int, a bool, a nested object), which Prisma.InputJsonValue
      // cannot express as a parameter type.
      update: { value: value as never, updatedBy },
      create: { key, value: value as never, updatedBy },
    });
    this.invalidate();
  }

  /**
   * Writes several settings as one unit.
   *
   * All-or-nothing on purpose. An admin editing the recognition group is changing
   * one coherent policy; applying half of it because the fourth write failed would
   * leave the product in a state nobody chose — a minimum above the maximum, say,
   * which makes every send fail.
   */
  async setMany(values: ReadonlyMap<string, unknown>, updatedBy: string | null): Promise<void> {
    if (values.size === 0) return;
    await this.prisma.db.$transaction(
      [...values].map(([key, value]) =>
        this.prisma.db.setting.upsert({
          where: { key },
          update: { value: value as never, updatedBy },
          create: { key, value: value as never, updatedBy },
        }),
      ),
    );
    this.invalidate();
  }

  /**
   * Every stored setting. For the admin screen and for cross-key validation.
   * A copy, not the live cache — a caller that mutated it would silently rewrite
   * the business rules of every request served for the next five seconds.
   */
  async snapshot(): Promise<ReadonlyMap<string, unknown>> {
    return new Map(await this.all());
  }
}
