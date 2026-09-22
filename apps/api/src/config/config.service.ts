/**
 * Typed, grouped access to the validated environment.
 *
 * Deliberately not `@nestjs/config`: that module hands out `get<T>(key)` with a
 * caller-supplied type parameter, which is an unchecked cast wearing a type
 * signature. Here the shape is inferred from the Zod schema, so a renamed variable
 * is a compile error rather than a runtime `undefined`.
 */
import { Injectable } from '@nestjs/common';

import type { Env } from './env.schema.js';

/** Milliseconds for durations written as `15m` / `30d` / `900s`. */
export function durationToMs(value: string): number {
  const match = /^(\d+)(ms|s|m|h|d)?$/.exec(value.trim());
  if (!match) throw new Error(`Not a duration: ${value}`);
  const amount = Number(match[1]);
  const unit = match[2] ?? 's';
  const factor: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
  const multiplier = factor[unit];
  if (multiplier === undefined) throw new Error(`Not a duration unit: ${unit}`);
  return amount * multiplier;
}

@Injectable()
export class AppConfigService {
  constructor(
    private readonly env: Env,
    /** Pre-read at boot so a broken CA path fails the deploy, not the first login. */
    private readonly caBundle: Buffer | null,
  ) {}

  /** Escape hatch for the rare consumer that needs the whole parsed object. */
  get raw(): Readonly<Env> {
    return this.env;
  }

  get isProduction(): boolean {
    return this.env.NODE_ENV === 'production';
  }

  get isTest(): boolean {
    return this.env.NODE_ENV === 'test';
  }

  get http() {
    return {
      port: this.env.API_PORT,
      apiUrl: this.env.API_URL,
      webUrl: this.env.WEB_URL,
      logLevel: this.env.LOG_LEVEL,
      nodeEnv: this.env.NODE_ENV,
      /**
       * Unset means "on everywhere except production". The document is a
       * complete map of every admin and payout route, served to anybody who
       * asks; turning it on in production has to be somebody's decision rather
       * than the default that came with the framework.
       */
      swaggerEnabled: this.env.SWAGGER_ENABLED ?? this.env.NODE_ENV !== 'production',
    } as const;
  }

  get company() {
    return {
      timezone: this.env.COMPANY_TIMEZONE,
      defaultLocale: this.env.DEFAULT_LOCALE,
    } as const;
  }

  get database() {
    return { url: this.env.DATABASE_URL } as const;
  }

  get jobs() {
    return {
      enabled: this.env.JOBS_ENABLED,
      pollIntervalMs: this.env.JOBS_POLL_INTERVAL_MS,
    } as const;
  }

  get auth() {
    return {
      accessSecret: this.env.JWT_ACCESS_SECRET,
      refreshSecret: this.env.JWT_REFRESH_SECRET,
      accessTtlMs: durationToMs(this.env.JWT_ACCESS_TTL),
      refreshTtlMs: durationToMs(this.env.JWT_REFRESH_TTL),
      cookieDomain: this.env.COOKIE_DOMAIN,
      cookieSecure: this.env.COOKIE_SECURE,
      /**
       * Belt and braces behind the boot-time production guard: even if that check
       * were ever bypassed, the bypass route itself asks this getter, and it is
       * hard-wired to false outside development.
       */
      devAuthBypass: this.env.DEV_AUTH_BYPASS && this.env.NODE_ENV !== 'production',
    } as const;
  }

  get ldap() {
    return {
      url: this.env.LDAP_URL,
      isSecure: this.env.LDAP_URL.startsWith('ldaps://'),
      caBundle: this.caBundle,
      rejectUnauthorized: this.env.LDAP_TLS_REJECT_UNAUTHORIZED,
      domain: this.env.LDAP_DOMAIN,
      netbiosDomain: this.env.LDAP_NETBIOS_DOMAIN ?? this.env.LDAP_DOMAIN.split('.')[0] ?? '',
      baseDn: this.env.LDAP_BASE_DN,
      userBaseDn: this.env.LDAP_USER_BASE_DN,
      groupBaseDn: this.env.LDAP_GROUP_BASE_DN,
      bindDn: this.env.LDAP_BIND_DN,
      bindPassword: this.env.LDAP_BIND_PASSWORD,
      searchFilter: this.env.LDAP_SEARCH_FILTER,
      syncFilter: this.env.LDAP_SYNC_FILTER,
      pageSize: this.env.LDAP_PAGE_SIZE,
      followReferrals: this.env.LDAP_FOLLOW_REFERRALS,
      cacheTtlSeconds: this.env.LDAP_CACHE_TTL,
      syncCron: this.env.LDAP_SYNC_CRON,
    } as const;
  }

  /**
   * The AD group that bootstraps the first SUPER_ADMIN, or null to do nothing.
   * Read once at boot by SuperAdminBootstrap and never in a request path.
   */
  get bootstrapSuperAdminGroupDn(): string | null {
    return this.env.BOOTSTRAP_SUPER_ADMIN_GROUP_DN?.trim() ?? null;
  }

  /** The monthly allowance rollover. Read by PeriodRolloverJob. */
  get periodRolloverCron(): string {
    return this.env.PERIOD_ROLLOVER_CRON;
  }

  /** The daily birthday and anniversary run. Read by CelebrationsJob. */
  get celebrationCron(): string {
    return this.env.CELEBRATION_CRON;
  }

  /** The expired-voucher refund sweep. Read by VoucherSweepJob. */
  get voucherSweepCron(): string {
    return this.env.VOUCHER_SWEEP_CRON;
  }

  /**
   * BOOTSTRAP values only. Nothing in a request path may read these — the Setting
   * table is authoritative once seeded, or the admin panel silently does nothing.
   */
  get businessRuleBootstrap() {
    return {
      monthlyAllowance: this.env.DEFAULT_MONTHLY_ALLOWANCE,
      minRecognitionAmount: this.env.MIN_RECOGNITION_AMOUNT,
      maxRecognitionAmount: this.env.MAX_RECOGNITION_AMOUNT,
      maxRecognitionsPerDay: this.env.MAX_RECOGNITIONS_PER_DAY,
      maxRecognitionsPerRecipientPerMonth: this.env.MAX_RECOGNITIONS_PER_RECIPIENT_PER_MONTH,
      allowanceRollover: this.env.ALLOWANCE_ROLLOVER,
    } as const;
  }

  get otel() {
    return {
      enabled: this.env.OTEL_ENABLED,
      endpoint: this.env.OTEL_EXPORTER_OTLP_ENDPOINT ?? null,
      serviceName: this.env.OTEL_SERVICE_NAME,
    } as const;
  }
}
