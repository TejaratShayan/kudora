/**
 * The single Zod schema for EVERY variable in .env (§9).
 *
 * Two jobs:
 *   1. Parse and coerce the whole environment once, at boot, so nothing downstream
 *      ever touches `process.env` again or has to guess whether a value is a string
 *      or a number.
 *   2. Fail fast with a readable report. A half-configured API that starts and then
 *      throws on the first login is far worse than one that refuses to boot.
 *
 * Note what is deliberately NOT here: the Kudos business rules. The env values for
 * allowance and recognition limits are parsed (they exist in .env and an unknown key
 * should be visible), but they are only a BOOTSTRAP for the Setting table. Request
 * paths must read Setting via SettingsService, never these values, or the admin
 * panel silently does nothing.
 */
import { z } from 'zod';

/** `FOO=` in a dotenv file yields `''`, which is not the same as "unset". */
const optionalString = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z.string().optional(),
);

/** dotenv gives us strings; `z.coerce.boolean()` would treat "false" as true. */
const bool = (defaultValue: boolean) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z
      .enum(['true', 'false', '1', '0'])
      .default(defaultValue ? 'true' : 'false')
      .transform((v) => v === 'true' || v === '1'),
  );

const port = z.coerce.number().int().min(1).max(65_535);
const positiveInt = z.coerce.number().int().positive();

/**
 * A cron expression, validated loosely on shape only. cron-parser is the real
 * authority (see src/jobs/jobs.scheduler.ts); this catches typos like an empty
 * string or a 4-field pattern before they reach it.
 */
const cron = z
  .string()
  .trim()
  .refine((v) => v.split(/\s+/).length === 5 || v.split(/\s+/).length === 6, {
    message: 'expected a 5- or 6-field cron expression',
  });

/** An IANA zone name that this Node build actually knows about. */
const timezone = z.string().refine(
  (tz) => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  },
  { message: 'not an IANA timezone this Node build recognises' },
);

/** "15m" / "30d" / "900s" / plain seconds. */
const duration = z
  .string()
  .trim()
  .regex(/^\d+(ms|s|m|h|d)?$/, { message: 'expected a duration like 15m, 30d or 900s' });

export const envSchema = z.object({
  // ── Runtime ────────────────────────────────────────────────────────────────
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: port.default(3000),
  WEB_PORT: port.default(5173),
  API_URL: z.url(),
  WEB_URL: z.url(),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent']).default('info'),
  /**
   * Whether to serve `/api/docs`.
   *
   * Genuinely tri-state, which is why it has no `bool()` default: unset means
   * "follow NODE_ENV" (on in development, off in production), and an explicit
   * `true` or `false` overrides that either way. A plain boolean default could
   * not express "the deployment has not said", and the safe production value is
   * the opposite of the useful development one.
   */
  SWAGGER_ENABLED: z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true' || v === '1')),

  // ── Company / locale ───────────────────────────────────────────────────────
  // Postgres runs in UTC on purpose. This zone is a business-rule and presentation
  // concern applied in application code only (period edges, day keys, digests).
  COMPANY_TIMEZONE: timezone.default('Asia/Tehran'),
  DEFAULT_LOCALE: z.enum(['en', 'fa']).default('en'),

  // ── Postgres ───────────────────────────────────────────────────────────────
  POSTGRES_USER: z.string().min(1),
  POSTGRES_PASSWORD: z.string().min(1),
  POSTGRES_DB: z.string().min(1),
  POSTGRES_PORT: port.default(5432),
  DATABASE_URL: z.string().startsWith('postgres'),
  // CLI-only (prisma migrate). Never used by the running API.
  SHADOW_DATABASE_URL: optionalString,
  TEST_DATABASE_URL: optionalString,

  // ── Background jobs ────────────────────────────────────────────────────────
  // The queue lives in Postgres (see src/jobs). There is no broker to configure.
  //
  // JOBS_ENABLED exists for the deployment that runs several API replicas behind
  // a load balancer and wants exactly one of them doing background work. Leaving
  // it true everywhere is also correct — the claim is race-free — but concentrating
  // the nightly sync on one process makes its logs easier to follow.
  JOBS_ENABLED: bool(true),
  JOBS_POLL_INTERVAL_MS: positiveInt.default(5_000),

  // ── Auth ───────────────────────────────────────────────────────────────────
  JWT_ACCESS_SECRET: z.string().min(32, 'must be at least 32 characters'),
  JWT_REFRESH_SECRET: z.string().min(32, 'must be at least 32 characters'),
  JWT_ACCESS_TTL: duration.default('15m'),
  JWT_REFRESH_TTL: duration.default('30d'),
  COOKIE_DOMAIN: z.string().min(1).default('localhost'),
  COOKIE_SECURE: bool(false),
  DEV_AUTH_BYPASS: bool(false),

  // ── Directory (Active Directory — see ADR-0002) ─────────────────────────────
  LDAP_URL: z
    .string()
    .regex(/^ldaps?:\/\//, { message: 'must start with ldap:// or ldaps://' }),
  /**
   * Diagnostics only. The DC certificate is a wildcard, so connecting by IP fails
   * hostname verification — LdapService will NOT fall back to this automatically.
   */
  LDAP_HOST_FALLBACK_IP: optionalString,
  LDAP_CA_BUNDLE: optionalString,
  LDAP_TLS_REJECT_UNAUTHORIZED: bool(true),
  LDAP_DOMAIN: z.string().min(1),
  /** Needed to build a `DOMAIN\user` bind form; falls back to the DNS label. */
  LDAP_NETBIOS_DOMAIN: optionalString,
  LDAP_BASE_DN: z.string().min(1),
  LDAP_USER_BASE_DN: z.string().min(1),
  LDAP_GROUP_BASE_DN: z.string().min(1),
  /** Bind identity lives ONLY here. The account is temporary and personal today. */
  LDAP_BIND_DN: z.string().min(1),
  LDAP_BIND_PASSWORD: z.string().min(1),
  LDAP_SEARCH_FILTER: z
    .string()
    .min(1)
    .refine((v) => v.includes('{{username}}'), {
      message: 'must contain the {{username}} placeholder — it is substituted with RFC 4515 escaping, never concatenated',
    }),
  LDAP_SYNC_FILTER: z.string().min(1),
  // AD caps a single result set at 1000 entries, so paging is mandatory, not an
  // optimisation. Anything above 1000 would be silently clamped by the DC.
  LDAP_PAGE_SIZE: positiveInt.max(1000).default(500),
  LDAP_FOLLOW_REFERRALS: bool(false),
  LDAP_CACHE_TTL: z.coerce.number().int().min(0).default(300),
  LDAP_SYNC_CRON: cron.default('0 2 * * *'),
  /**
   * The AD group whose members are SUPER_ADMIN, applied as a role mapping at boot.
   *
   * It exists to break a deadlock rather than to add a way of granting roles:
   * every route on AccessAdminController requires SUPER_ADMIN, including the one
   * that CREATES role mappings, so on a fresh deployment against a real directory
   * there is no first administrator and no way to appoint one. The alternatives
   * were a hardcoded account or an INSERT run by hand against production; this is
   * neither, and it is swappable the way the bind identity is.
   *
   * Applied ONCE. If a mapping for this DN already exists it is left exactly as
   * it is, so the admin panel stays authoritative after first run — including a
   * deliberate deactivation. Pointing this at a different group is then the
   * config-only way back in if the panel is ever used to lock everybody out.
   */
  BOOTSTRAP_SUPER_ADMIN_GROUP_DN: optionalString.refine(
    (v) => v === undefined || /^CN=/i.test(v.trim()),
    {
      message:
        'expected a GROUP dn starting with CN= — memberOf lists groups, never the OU a user sits in',
    },
  ),
  // Consumed by docker-compose / the offline OpenLDAP container only.
  LDAP_ADMIN_PASSWORD: optionalString,
  LDAP_CONFIG_PASSWORD: optionalString,
  LDAP_PORT: port.optional(),
  LDAPS_PORT: port.optional(),

  // ── Kudos business rules — BOOTSTRAP ONLY (Setting is authoritative) ───────
  DEFAULT_MONTHLY_ALLOWANCE: positiveInt.default(500),
  MIN_RECOGNITION_AMOUNT: positiveInt.default(5),
  MAX_RECOGNITION_AMOUNT: positiveInt.default(100),
  MAX_RECOGNITIONS_PER_DAY: positiveInt.default(15),
  MAX_RECOGNITIONS_PER_RECIPIENT_PER_MONTH: positiveInt.default(5),
  RECOGNITION_EDIT_WINDOW_MINUTES: z.coerce.number().int().min(0).default(5),
  MESSAGE_MIN_LENGTH: positiveInt.default(10),
  MESSAGE_MAX_LENGTH: positiveInt.default(500),
  MAX_TAGS_PER_RECOGNITION: positiveInt.default(3),
  ALLOWANCE_ROLLOVER: bool(false),
  EARNED_BALANCE_EXPIRY: bool(false),

  // ── Scheduled jobs ─────────────────────────────────────────────────────────
  /**
   * DAILY, and not "the 1st of the month" — which is the trap this used to sit in.
   *
   * `0 0 1 * *` is the first of the GREGORIAN month. The allowance period is a
   * JALALI month, and the two share a start date roughly never: 1 Mehr 1405 is
   * 23 September 2026, so a rollover waiting for 1 October would have opened the
   * month eight days late. Shahrivar was skipped outright, because a run that
   * finally fires opens the period it finds itself in and the one before it has
   * gone. Cron has no Jalali calendar and never will.
   *
   * So it asks every night instead. `PeriodRolloverService` is idempotent by
   * construction — it opens the period for the current Jalali month if it is not
   * open, and every grant is keyed (user, period) in the ledger — so a run on the
   * 12th of a month is a few reads and no writes. Daily also survives an outage:
   * the scheduler computes the NEXT occurrence from now, so a process that was
   * down over the boundary never catches up a missed monthly slot, and everybody
   * waits another month.
   */
  PERIOD_ROLLOVER_CRON: cron.default('0 0 * * *'),
  /**
   * The daily celebration run. 01:00 is after midnight in COMPANY_TIMEZONE — a
   * birthday is a local calendar date, so the run has to fall inside the day it
   * pays for — and an hour clear of the directory sync that corrects those dates.
   */
  CELEBRATION_CRON: cron.default('0 1 * * *'),
  /**
   * The expired-voucher sweep. Frequent by design: a café voucher lives fifteen
   * minutes, and coins held overnight over an uncollected coffee would be a worse
   * outcome than the sweep costing an indexed query every five minutes.
   */
  VOUCHER_SWEEP_CRON: cron.default('*/5 * * * *'),
  RECONCILIATION_CRON: cron.default('0 3 * * *'),
  LEADERBOARD_REBUILD_CRON: cron.default('0 4 * * *'),
  DIGEST_CRON: cron.default('0 9 * * 1'),
  NUDGE_CRON: cron.default('0 10 * * 3'),

  // No email. Notifications are in-app only, so there is no SMTP block here —
  // validating transport settings for a transport that does not exist is how a
  // deployment ends up believing mail is configured.

  // ── Integrations (all optional; features degrade cleanly when unset) ───────
  SLACK_BOT_TOKEN: optionalString,
  SLACK_SIGNING_SECRET: optionalString,
  SLACK_DEFAULT_CHANNEL: optionalString,
  TEAMS_WEBHOOK_URL: optionalString,

  // ── Observability ──────────────────────────────────────────────────────────
  OTEL_ENABLED: bool(false),
  OTEL_EXPORTER_OTLP_ENDPOINT: optionalString,
  OTEL_SERVICE_NAME: z.string().min(1).default('kudora-api'),

  // ── Dev tooling ────────────────────────────────────────────────────────────
  PHPLDAPADMIN_PORT: port.optional(),
});

export type Env = z.infer<typeof envSchema>;

/**
 * Placeholder marker used by .env / .env.example for values that must be
 * regenerated before any shared environment. Any secret still containing it is a
 * hard boot failure in production.
 */
const PLACEHOLDER_MARKERS = ['dev-only', 'change-me'] as const;

const SECRET_KEYS = ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'] as const;

/**
 * Production refuses to start on any of these. They are separate from the schema
 * because each is a cross-field rule: the value is individually valid, and only
 * illegal in combination with NODE_ENV=production.
 */
export function productionGuardViolations(env: Env): string[] {
  if (env.NODE_ENV !== 'production') return [];
  const problems: string[] = [];

  if (env.DEV_AUTH_BYPASS) {
    problems.push('DEV_AUTH_BYPASS=true would let anyone log in as any user without a password.');
  }
  if (!env.COOKIE_SECURE) {
    problems.push('COOKIE_SECURE=false would send the refresh-token cookie over plaintext HTTP.');
  }
  if (!env.LDAP_URL.startsWith('ldaps://')) {
    problems.push(`LDAP_URL must use ldaps:// in production (got "${env.LDAP_URL}") — a plaintext bind sends the user's password in the clear.`);
  }
  for (const key of SECRET_KEYS) {
    const value = env[key];
    const marker = PLACEHOLDER_MARKERS.find((m) => value.toLowerCase().includes(m));
    if (marker) {
      problems.push(`${key} still contains the placeholder "${marker}". Regenerate it: openssl rand -base64 48`);
    }
  }
  // Not in the brief's list, but the same class of mistake and just as fatal.
  if (!env.LDAP_TLS_REJECT_UNAUTHORIZED) {
    problems.push('LDAP_TLS_REJECT_UNAUTHORIZED=false disables certificate verification. Import the CA bundle instead.');
  }
  if (env.LDAP_URL.startsWith('ldaps://') && !env.LDAP_CA_BUNDLE) {
    problems.push('LDAP_CA_BUNDLE is required with ldaps:// — the DC serves only its leaf certificate.');
  }

  return problems;
}
