/**
 * Kudora seed — milestone 1.
 *
 * Produces enough real-shaped data that every screen in the brief has something to
 * render: 6 closed allowance periods plus the current open one, ~500 historical
 * recognitions, wallets, and a complete ledger.
 *
 * TWO INVARIANTS THIS SCRIPT MUST NOT BREAK
 *   1. LedgerEntry is the source of truth. Every wallet balance written here is
 *      the arithmetic result of ledger entries, never an independently invented
 *      number. If the two disagree, the nightly reconciliation job (§9) fires.
 *   2. Coin conservation. Every SEND has a matching RECEIVE; multiplier top-ups are
 *      posted separately as BONUS so the company pool's contribution is auditable.
 *
 * People come from infra/ldap/bootstrap/02-users.ldif — the same file the offline
 * directory boots from, exported from the real AD. Seeding from the LDIF rather
 * than from AD directly keeps this script offline-capable and deterministic.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { config as loadEnv } from 'dotenv';
import { PrismaPg } from '@prisma/adapter-pg';

import {
  ALLOWANCE_DEFAULTS,
  ANTI_TRADING_DEFAULTS,
  CAFE_DEFAULTS,
  CELEBRATION_DEFAULTS,
  SURVEY_DEFAULTS,
  DEPARTMENTS,
  RECOGNITION_RULES,
  applyMultiplier,
  applyPairCap,
  canonicalDepartmentSlug,
  generateVoucherCode,
  voucherExpiresAt,
} from '@kudora/shared';

import { currentPeriodKey, jalaliMonthBounds } from '../src/common/time/company-time.js';
import { PrismaClient } from '../src/generated/prisma/client.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '../../..');
const LDIF_PATH = resolve(REPO_ROOT, 'infra/ldap/bootstrap/02-users.ldif');

// This script runs under tsx, not the Prisma CLI, so prisma.config.ts never loads.
// Without this, DATABASE_URL is undefined even though `pnpm db:deploy` works fine.
loadEnv({ path: resolve(REPO_ROOT, '.env') });

/** "Today" for the seed. Fixed so reruns are reproducible. */
const NOW = new Date('2026-08-05T12:00:00Z');
const PERIOD_COUNT = 7; // 6 closed + 1 open
const TARGET_RECOGNITIONS = 500;

// ─────────────────────────────────────────────────────────────────────────────
// Deterministic randomness — a fixed seed means CI, review and local dev all see
// the same fixtures, so a screenshot diff means a real change.
// ─────────────────────────────────────────────────────────────────────────────
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(0x4b55_444f);
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
const pickN = <T>(xs: readonly T[], n: number): T[] => {
  const pool = [...xs];
  const out: T[] = [];
  while (out.length < n && pool.length) out.push(pool.splice(Math.floor(rand() * pool.length), 1)[0]!);
  return out;
};
const randInt = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));

// ─────────────────────────────────────────────────────────────────────────────
// LDIF parsing (RFC 2849: unfold continuations, decode base64 `::` values)
// ─────────────────────────────────────────────────────────────────────────────
interface SeedUser {
  uid: string;
  displayName: string;
  givenName: string;
  sn: string;
  mail: string | null;
  title: string | null;
  departmentRaw: string | null;
  managerUid: string | null;
}

function parseLdifUsers(text: string): SeedUser[] {
  const blocks = text.replace(/\n /g, '').split(/\n\s*\n/);
  const users: SeedUser[] = [];

  for (const block of blocks) {
    if (!block.trim()) continue;
    const attrs = new Map<string, string[]>();
    for (const line of block.split('\n')) {
      const m = /^([A-Za-z][\w-]*)(::?)\s?(.*)$/.exec(line);
      if (!m) continue;
      const [, key, sep, raw] = m;
      const value = sep === '::' ? Buffer.from(raw!, 'base64').toString('utf8') : raw!;
      const k = key!.toLowerCase();
      attrs.set(k, [...(attrs.get(k) ?? []), value]);
    }
    const uid = attrs.get('uid')?.[0];
    if (!uid) continue;

    const managerDn = attrs.get('manager')?.[0] ?? null;
    users.push({
      uid,
      displayName: attrs.get('displayname')?.[0] ?? attrs.get('cn')?.[0] ?? uid,
      givenName: attrs.get('givenname')?.[0] ?? '',
      sn: attrs.get('sn')?.[0] ?? '',
      mail: attrs.get('mail')?.[0] ?? null,
      title: attrs.get('title')?.[0] ?? null,
      // The exporter writes the canonical value to departmentNumber and preserves
      // the messy original in `ou`, so the canonicalisation path is exercised here.
      departmentRaw: attrs.get('ou')?.[0] ?? attrs.get('departmentnumber')?.[0] ?? null,
      managerUid: managerDn ? (/uid=([^,]+)/.exec(managerDn)?.[1] ?? null) : null,
    });
  }
  return users;
}

// ─────────────────────────────────────────────────────────────────────────────
// Reference data
// ─────────────────────────────────────────────────────────────────────────────
/**
 * `suggested` pre-fills the composer's amount when the label is picked. It is a
 * nudge, not a rule: nothing server-side reads it, and the sender can type over it.
 * The values follow the weight — a label meant for a rare, larger act suggests more
 * — and all sit inside the default 5–100 send range.
 */
const TAGS = [
  { slug: 'ownership', en: 'Ownership', fa: 'مالکیت', icon: 'flag', color: '#F5A524', bps: 10000, suggested: 25 },
  { slug: 'craftsmanship', en: 'Craftsmanship', fa: 'استادکاری', icon: 'hammer', color: '#38A3F1', bps: 10000, suggested: 25 },
  { slug: 'outstanding-leadership', en: 'Outstanding Leadership', fa: 'رهبری برجسته', icon: 'compass', color: '#FF6B6B', bps: 10000, suggested: 50 },
  { slug: 'mentoring', en: 'Mentoring', fa: 'منتورینگ', icon: 'sprout', color: '#38A3F1', bps: 11000, suggested: 25 },
  // Quarterly focus tag — worth x1.25 to the receiver, charged at face value to
  // the sender and topped up from the company pool (§5).
  { slug: 'customer-obsession', en: 'Customer Obsession', fa: 'مشتری‌مداری', icon: 'heart-handshake', color: '#FF6B6B', bps: 12500, suggested: 50 },
  { slug: 'teamwork', en: 'Teamwork', fa: 'کار تیمی', icon: 'users', color: '#262E3B', bps: 10000, suggested: 25 },
  { slug: 'above-and-beyond', en: 'Above & Beyond', fa: 'فراتر از انتظار', icon: 'rocket', color: '#F5A524', bps: 11500, suggested: 75 },
  { slug: 'problem-solving', en: 'Problem Solving', fa: 'حل مسئله', icon: 'puzzle', color: '#38A3F1', bps: 10000, suggested: 25 },
  { slug: 'reliability', en: 'Reliability', fa: 'قابل اتکا بودن', icon: 'anchor', color: '#262E3B', bps: 10000, suggested: 15 },
  { slug: 'knowledge-sharing', en: 'Knowledge Sharing', fa: 'اشتراک دانش', icon: 'book-open', color: '#F5A524', bps: 10000, suggested: 15 },
  { slug: 'calm-under-pressure', en: 'Calm Under Pressure', fa: 'آرامش زیر فشار', icon: 'shield', color: '#0B5E9E', bps: 10000, suggested: 25 },
  { slug: 'quiet-hero', en: 'Quiet Hero', fa: 'قهرمان بی‌ادعا', icon: 'moon', color: '#B22D26', bps: 11000, suggested: 50 },
] as const;

const MESSAGES = [
  'Stayed on the call until the customer was actually unblocked, not until the ticket was closed.',
  'Reviewed my migration PR at 11pm the night before the release. Caught a data-loss bug I had missed.',
  'Walked me through the whole deployment pipeline on my second day. I stopped being scared of prod.',
  'Rewrote the retry logic so it stops hammering the payment provider. Support tickets dropped noticeably.',
  'Took the on-call handover during Nowruz so the rest of us could actually rest.',
  'Turned a two-hour meeting into a one-page decision doc that everybody understood.',
  'Found the root cause of the memory leak nobody else could reproduce. Three days of patient digging.',
  'Sat with the finance team until the reconciliation numbers finally matched. Not their job, did it anyway.',
  'Rebuilt the onboarding checklist after noticing every new joiner asked the same four questions.',
  'Pushed back on a deadline that would have shipped something broken. That took real courage.',
  'Answered my "quick question" for forty minutes without once making me feel slow.',
  'Noticed the dashboard had been silently failing for a week and quietly fixed it before anyone complained.',
  'Wrote the incident postmortem without blaming a single person, and we all learned more because of it.',
  'Covered my shift when my kid was sick. Did not make me ask twice.',
  'Refactored the export job from 40 minutes to 90 seconds. Nobody asked; everybody benefits.',
  'Translated the whole admin UI into Persian and caught layout bugs the rest of us never saw.',
  'Spotted the security issue in the auth flow during review. We would have shipped it otherwise.',
  'Ran the customer workshop solo when I was stuck in traffic, and it went better than planned.',
  'Documented the LDAP sync properly so the next person does not have to reverse-engineer it.',
  'Kept the team calm during the outage. Steady hands make everyone else steadier.',
] as const;

/**
 * Café menu (note 3). Cheap, high-frequency, no approval, daily-limited.
 *
 * Prices assume a 500ᵏ monthly allowance across ~72 people: a coffee at 60ᵏ is
 * affordable from a couple of genuine recognitions, which is the intent — the café
 * is the everyday reason to care about your earned balance, not a once-a-year prize.
 *
 * Every field here is admin-editable after seeding (note 2). Nothing in the app
 * branches on these slugs.
 */
const CAFE_ITEMS = [
  { slug: 'espresso', en: 'Espresso', fa: 'اسپرسو', cost: 40, daily: 3 },
  { slug: 'americano', en: 'Americano', fa: 'آمریکانو', cost: 50, daily: 3 },
  { slug: 'latte', en: 'Caffè Latte', fa: 'کافه لاته', cost: 60, daily: 2 },
  { slug: 'cappuccino', en: 'Cappuccino', fa: 'کاپوچینو', cost: 60, daily: 2 },
  { slug: 'mocha', en: 'Mocha', fa: 'موکا', cost: 70, daily: 2 },
  { slug: 'tea', en: 'Persian Tea', fa: 'چای', cost: 20, daily: 5 },
  { slug: 'herbal-tea', en: 'Herbal Infusion', fa: 'دمنوش', cost: 25, daily: 5 },
  { slug: 'hot-chocolate', en: 'Hot Chocolate', fa: 'شکلات داغ', cost: 70, daily: 2 },
  { slug: 'iced-coffee', en: 'Iced Coffee', fa: 'قهوه سرد', cost: 65, daily: 2 },
  { slug: 'fresh-juice', en: 'Fresh Juice', fa: 'آبمیوه طبیعی', cost: 80, daily: 2 },
  { slug: 'croissant', en: 'Croissant', fa: 'کروسان', cost: 90, daily: 2 },
  { slug: 'cake-slice', en: 'Slice of Cake', fa: 'یک برش کیک', cost: 100, daily: 1 },
] as const;

const REWARDS = [
  { slug: 'hoodie', en: 'Kudora Hoodie', fa: 'هودی کودورا', cost: 1200, cat: 'PHYSICAL', stock: 40 },
  { slug: 'mechanical-keyboard', en: 'Mechanical Keyboard', fa: 'کیبورد مکانیکی', cost: 4500, cat: 'PHYSICAL', stock: 8 },
  { slug: 'noise-cancelling-headphones', en: 'Noise-Cancelling Headphones', fa: 'هدفون نویز کنسلینگ', cost: 7000, cat: 'PHYSICAL', stock: 5 },
  { slug: 'ergonomic-mouse', en: 'Ergonomic Mouse', fa: 'ماوس ارگونومیک', cost: 1800, cat: 'PHYSICAL', stock: 15 },
  { slug: 'water-bottle', en: 'Insulated Water Bottle', fa: 'قمقمه', cost: 500, cat: 'PHYSICAL', stock: 60 },
  { slug: 'desk-plant', en: 'Desk Plant', fa: 'گلدان رومیزی', cost: 400, cat: 'PHYSICAL', stock: 50 },
  { slug: 'day-off', en: 'An Extra Day Off', fa: 'یک روز مرخصی اضافه', cost: 6000, cat: 'EXPERIENCE', stock: null },
  { slug: 'lunch-with-ceo', en: 'Lunch with the CEO', fa: 'ناهار با مدیرعامل', cost: 3000, cat: 'EXPERIENCE', stock: 12 },
  { slug: 'conference-ticket', en: 'Conference Ticket', fa: 'بلیت کنفرانس', cost: 9000, cat: 'EXPERIENCE', stock: 6 },
  { slug: 'team-dinner', en: 'Team Dinner (you pick)', fa: 'شام تیمی', cost: 5000, cat: 'EXPERIENCE', stock: 10 },
  { slug: 'late-start', en: 'Late Start Voucher', fa: 'کوپن دیر آمدن', cost: 700, cat: 'EXPERIENCE', stock: null },
  { slug: 'online-course', en: 'Online Course of Your Choice', fa: 'دوره آنلاین دلخواه', cost: 3500, cat: 'EXPERIENCE', stock: 25 },
  { slug: 'book-budget', en: 'Book Budget', fa: 'بودجه کتاب', cost: 1500, cat: 'EXPERIENCE', stock: null },
  { slug: 'gift-card-small', en: 'Gift Card', fa: 'کارت هدیه', cost: 2000, cat: 'MONETARY', stock: null },
  { slug: 'gift-card-large', en: 'Large Gift Card', fa: 'کارت هدیه بزرگ', cost: 5000, cat: 'MONETARY', stock: null },
  { slug: 'bonus-payout', en: 'Payroll Bonus', fa: 'پاداش حقوقی', cost: 10000, cat: 'MONETARY', stock: null },
  { slug: 'charity-education', en: 'Donation: Education Fund', fa: 'کمک به آموزش', cost: 1000, cat: 'CHARITY', stock: null },
  { slug: 'charity-animals', en: 'Donation: Animal Shelter', fa: 'کمک به پناهگاه حیوانات', cost: 1000, cat: 'CHARITY', stock: null },
  { slug: 'charity-trees', en: 'Donation: Plant 50 Trees', fa: 'کاشت ۵۰ درخت', cost: 1500, cat: 'CHARITY', stock: null },
  { slug: 'custom-request', en: 'Something Else (ask us)', fa: 'چیز دیگر', cost: 2500, cat: 'CUSTOM', stock: null },
] as const;

/**
 * Suppliers. The company café is one of these, not a special case in the code.
 *
 * `rewardSlugs` is how the seed attributes existing items; anything not listed stays
 * unattributed rather than being assigned an invented supplier. The `default*` fields
 * pre-fill the admin's reward form and are never read at redemption time.
 */
const VENDORS = [
  {
    slug: 'company-cafe',
    en: 'Company Café',
    fa: 'کافهٔ شرکت',
    descEn: 'The counter on the ground floor. Show the code on your phone; it is valid for a few minutes.',
    descFa: 'پیشخوان طبقهٔ همکف. کد را روی گوشی نشان دهید؛ چند دقیقه اعتبار دارد.',
    contactEmail: null,
    // Everything the café sells is instant, unapproved and short-lived, so the form
    // for a new café item starts correct instead of starting at MANUAL.
    defaultFulfillmentType: 'INSTANT_VOUCHER' as const,
    defaultRequiresApproval: false,
    defaultVoucherTtlMinutes: CAFE_DEFAULTS.voucherTtlMinutes,
    // Café items are matched by category rather than listed: the menu is long and
    // changes, and `category = CAFE` is already the thing that decides behaviour.
    matchCategory: 'CAFE' as const,
    rewardSlugs: [] as readonly string[],
  },
  {
    slug: 'people-team',
    en: 'People Team',
    fa: 'تیم منابع انسانی',
    descEn: 'Time off, career and anything that needs a manager in the loop.',
    descFa: 'مرخصی، مسیر شغلی و هر چیزی که نیاز به تأیید مدیر دارد.',
    contactEmail: 'people@example.invalid',
    defaultFulfillmentType: 'MANUAL' as const,
    defaultRequiresApproval: true,
    defaultVoucherTtlMinutes: null,
    matchCategory: null,
    rewardSlugs: ['day-off', 'late-start', 'lunch-with-ceo', 'team-dinner'],
  },
  {
    slug: 'workplace-supplies',
    en: 'Workplace Supplies',
    fa: 'تدارکات اداری',
    descEn: 'Physical items, ordered in batches. Expect a couple of weeks.',
    descFa: 'اقلام فیزیکی که دسته‌ای سفارش می‌شوند. حدود دو هفته زمان می‌برد.',
    contactEmail: 'supplies@example.invalid',
    defaultFulfillmentType: 'MANUAL' as const,
    defaultRequiresApproval: false,
    defaultVoucherTtlMinutes: null,
    matchCategory: null,
    rewardSlugs: [
      'hoodie', 'mechanical-keyboard', 'noise-cancelling-headphones',
      'ergonomic-mouse', 'water-bottle', 'desk-plant',
    ],
  },
  {
    slug: 'learning-budget',
    en: 'Learning Budget',
    fa: 'بودجهٔ یادگیری',
    descEn: 'Courses, conferences and books.',
    descFa: 'دوره‌ها، کنفرانس‌ها و کتاب.',
    contactEmail: 'learning@example.invalid',
    defaultFulfillmentType: 'EXTERNAL' as const,
    defaultRequiresApproval: true,
    defaultVoucherTtlMinutes: null,
    matchCategory: null,
    rewardSlugs: ['conference-ticket', 'online-course', 'book-budget'],
  },
  {
    slug: 'payroll',
    en: 'Payroll',
    fa: 'حقوق و دستمزد',
    descEn: 'Anything that arrives as money. Lands with the next payroll run.',
    descFa: 'هر چیزی که به‌صورت پول پرداخت می‌شود. با فیش حقوقی بعدی واریز می‌شود.',
    contactEmail: 'payroll@example.invalid',
    defaultFulfillmentType: 'PAYROLL' as const,
    defaultRequiresApproval: true,
    defaultVoucherTtlMinutes: null,
    matchCategory: null,
    rewardSlugs: ['gift-card-small', 'gift-card-large', 'bonus-payout'],
  },
  {
    slug: 'charity-partners',
    en: 'Charity Partners',
    fa: 'شرکای خیریه',
    descEn: 'Donations made on your behalf. You get the receipt.',
    descFa: 'کمک‌هایی که به نام شما انجام می‌شود. رسید آن را دریافت می‌کنید.',
    contactEmail: 'giving@example.invalid',
    defaultFulfillmentType: 'EXTERNAL' as const,
    defaultRequiresApproval: false,
    defaultVoucherTtlMinutes: null,
    matchCategory: null,
    rewardSlugs: ['charity-education', 'charity-animals', 'charity-trees'],
  },
] as const;

const BADGES = [
  // Feature 9 (M5): survey-derived criteria EXTEND Badge.criteria rather than forming
  // a parallel system, so awarding runs through the SystemGrant path already proven
  // not to double-pay by the celebration tests.
  { slug: 'voice-heard', en: 'Voice Heard', tier: 'BRONZE', icon: 'megaphone', criteria: { kind: 'SURVEY_PARTICIPATION', threshold: 1 } },
  { slug: 'most-helpful', en: 'Most Helpful', tier: 'GOLD', icon: 'hand-heart', criteria: { kind: 'SURVEY_TOP_RATED', topN: 3 } },
  { slug: 'first-thanks', en: 'First Thanks', tier: 'BRONZE', icon: 'sparkle', criteria: { kind: 'GIVEN_COUNT', threshold: 1 } },
  { slug: 'mentor', en: 'Mentor', tier: 'SILVER', icon: 'sprout', criteria: { kind: 'TAG_COUNT', tag: 'mentoring', threshold: 10 } },
  { slug: 'cross-team-bridge', en: 'Cross-Team Bridge', tier: 'GOLD', icon: 'bridge', criteria: { kind: 'DISTINCT_DEPARTMENTS', threshold: 5 } },
  { slug: 'consistent-giver', en: 'Consistent Giver', tier: 'GOLD', icon: 'flame', criteria: { kind: 'GIVING_STREAK_MONTHS', threshold: 6 } },
  { slug: 'quiet-hero', en: 'Quiet Hero', tier: 'LEGEND', icon: 'moon', criteria: { kind: 'HIGH_RECEIVED_LOW_GIVEN', receivedMin: 500 } },
] as const;

// ─────────────────────────────────────────────────────────────────────────────
const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('DATABASE_URL is not set (expected in the repo-root .env)');

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

/** Running ledger balances, so balanceAfter is always arithmetic, never invented. */
const giving = new Map<string, number>();
const earned = new Map<string, number>();

/** Pair cap state, keyed "receiver:sender:season" — see applyPairCap. */
const pairSpendable = new Map<string, number>();
interface PairRow {
  receiverId: string; senderId: string; seasonId: string;
  receivedTotal: number; spendableTotal: number; forfeitedTotal: number;
  recognitionCount: number; firstAt: Date; lastAt: Date;
}
const pairRows = new Map<string, PairRow>();

/** How many ledger rows have already been flushed, so the café pass writes only its own. */
let ledgerWatermark = 0;
const ledgerRows: {
  userId: string; wallet: 'GIVING' | 'EARNED'; type: string;
  delta: number; balanceAfter: number; refType: string | null; refId: string | null;
  periodId: string | null; createdAt: Date;
}[] = [];

function post(
  userId: string,
  wallet: 'GIVING' | 'EARNED',
  type: string,
  delta: number,
  createdAt: Date,
  ref?: { refType: string; refId: string },
  periodId?: string,
) {
  const book = wallet === 'GIVING' ? giving : earned;
  const balanceAfter = (book.get(userId) ?? 0) + delta;
  if (balanceAfter < 0) {
    throw new Error(`seed bug: ${type} would drive ${wallet} negative for ${userId}`);
  }
  book.set(userId, balanceAfter);
  ledgerRows.push({
    userId, wallet, type, delta, balanceAfter,
    refType: ref?.refType ?? null, refId: ref?.refId ?? null,
    periodId: periodId ?? null, createdAt,
  });
}

async function main() {
  console.log('Kudora seed starting…');

  /**
   * This seed builds a HISTORY, not a set of rows.
   *
   * Reference data (departments, tags, rewards, settings) is upserted and is safely
   * re-runnable. The rest — seven months of recognitions, the ledger entries behind
   * them, the café voucher lifecycles — is generated fresh each time, so a second run
   * against a populated database appends a second history on top of the first. The
   * ledger stays internally consistent (SEND still equals RECEIVE) while every wallet
   * drifts from it, which the verifier at the end catches — but only after the damage
   * is done, and the append-only triggers mean it cannot be undone by hand.
   *
   * So the check is here, at the front, where the fix is still `db:reset`. It is
   * deliberately not an upsert-everything rewrite: replaying a fixed history would
   * make the "live" café vouchers permanently stale, and re-deriving one would need
   * the seed to become the very reconciliation job it exists to provide data for.
   */
  const existingRecognitions = await prisma.recognition.count();
  if (existingRecognitions > 0) {
    console.error(
      `\nThis database already holds ${existingRecognitions} recognitions.\n` +
        'The seed generates history rather than upserting it, so running it again would\n' +
        'stack a second history on the first and leave every wallet out of step with the\n' +
        'ledger — which the append-only triggers make impossible to clean up afterwards.\n\n' +
        'Reset first:  pnpm --filter @kudora/api exec prisma migrate reset --force\n',
    );
    process.exitCode = 1;
    return;
  }

  // 1. Departments ───────────────────────────────────────────────────────────
  const deptIdBySlug = new Map<string, string>();
  for (const d of DEPARTMENTS) {
    const row = await prisma.department.upsert({
      where: { slug: d.slug },
      update: { name: d.name, sortOrder: d.sortOrder },
      create: { slug: d.slug, name: d.name, sortOrder: d.sortOrder },
    });
    deptIdBySlug.set(d.slug, row.id);
    for (const alias of d.aliases) {
      await prisma.departmentAlias.upsert({
        where: { rawValue: alias },
        update: { departmentId: row.id },
        create: { rawValue: alias, departmentId: row.id },
      });
    }
  }
  console.log(`  departments: ${deptIdBySlug.size} (+aliases)`);

  // 2. People ────────────────────────────────────────────────────────────────
  const seedUsers = parseLdifUsers(readFileSync(LDIF_PATH, 'utf8'));
  if (seedUsers.length === 0) throw new Error(`no users parsed from ${LDIF_PATH}`);

  /**
   * Birthdays for the fixture.
   *
   * The live directory carries none — 0 of 72 — so without this the celebrations
   * rail has nothing to render and the birthday half of feature 7/8 cannot be
   * eyeballed at all. Real AD data will overwrite these on the first sync for
   * anyone who actually has the attribute.
   *
   * SPREAD ACROSS THE YEAR, then a handful deliberately dropped on the next few
   * REAL days. Same exception the café vouchers make and for the same reason: a
   * celebration is "today" relative to wall-clock time, and seeding it against the
   * frozen NOW would leave the rail permanently empty a few days after the seed ran.
   *
   * Includes 29 February on purpose. It is the one date whose handling is a
   * judgement call (celebrated on the 28th in common years), and a fixture that
   * omits it is a fixture that never exercises the rule.
   */
  const realToday = new Date();
  const birthdayFor = (index: number): Date => {
    if (index < 4) {
      // Today, tomorrow, and two later in the week — so the rail is populated the
      // moment you open it, with both a "today" and an "upcoming" case.
      const at = new Date(realToday.getTime() + [0, 0, 1, 3][index]! * 864e5);
      return new Date(Date.UTC(1990 + index, at.getUTCMonth(), at.getUTCDate()));
    }
    if (index === 4) return new Date(Date.UTC(1992, 1, 29));
    return new Date(Date.UTC(randInt(1968, 2001), randInt(0, 11), randInt(1, 28)));
  };

  const userIdByUid = new Map<string, string>();
  for (const [index, u] of seedUsers.entries()) {
    const slug = canonicalDepartmentSlug(u.departmentRaw);
    const row = await prisma.user.upsert({
      where: { samAccountName: u.uid },
      update: {},
      create: {
        ldapUid: `seed-guid-${u.uid}`,
        samAccountName: u.uid,
        userPrincipalName: u.mail,
        distinguishedName: `uid=${u.uid},ou=people,dc=kudora,dc=local`,
        email: u.mail,
        displayName: u.displayName,
        title: u.title,
        departmentRaw: u.departmentRaw,
        departmentId: slug ? deptIdBySlug.get(slug) ?? null : null,
        // Matches production: only ~11% of the directory has a photo, so the UI
        // must treat generated initials avatars as the normal case.
        hasDirectoryPhoto: rand() < 0.11,
        locale: 'fa',
        joinedAt: new Date(NOW.getTime() - randInt(60, 2200) * 864e5),
        birthday: birthdayFor(index),
        // One person opted out, so the privacy path is visible in development
        // rather than only in a test. Their grant is still paid; only the
        // announcement is suppressed.
        showBirthday: index !== 1,
        isActive: true,
      },
    });
    userIdByUid.set(u.uid, row.id);
    giving.set(row.id, 0);
    earned.set(row.id, 0);
  }
  // Manager links need every user to exist first.
  for (const u of seedUsers) {
    if (!u.managerUid) continue;
    const managerId = userIdByUid.get(u.managerUid);
    if (!managerId) continue;
    await prisma.user.update({
      where: { samAccountName: u.uid },
      data: { managerId, managerDn: `uid=${u.managerUid},ou=people,dc=kudora,dc=local` },
    });
  }
  const users = [...userIdByUid.values()];
  console.log(`  users: ${users.length}`);

  // 3. Tags, rewards, badges, season ─────────────────────────────────────────
  const tagIdBySlug = new Map<string, string>();
  const tagBps = new Map<string, number>();
  for (const [i, t] of TAGS.entries()) {
    const row = await prisma.tag.upsert({
      where: { slug: t.slug },
      update: {},
      create: {
        slug: t.slug, label: { en: t.en, fa: t.fa }, icon: t.icon,
        color: t.color, multiplierBps: t.bps, sortOrder: i,
        // Advisory only — pre-fills the composer, never read on the send path.
        suggestedAmount: t.suggested,
      },
    });
    tagIdBySlug.set(t.slug, row.id);
    tagBps.set(row.id, t.bps);
  }

  // Rewards are keyed by slug, so re-running updates rather than duplicates. Cost,
  // stock, approval and limits are NOT overwritten on update — once an admin edits
  // an item, the seed must never quietly revert their change (note 2).
  for (const [i, r] of REWARDS.entries()) {
    await prisma.reward.upsert({
      where: { slug: r.slug },
      update: {},
      create: {
        slug: r.slug,
        title: { en: r.en, fa: r.fa },
        description: { en: `${r.en} — redeemable with Kudos.`, fa: r.fa },
        cost: r.cost,
        category: r.cat as never,
        stock: r.stock,
        requiresApproval: r.cat === 'MONETARY' || r.cat === 'EXPERIENCE',
        fulfillmentType: r.cat === 'MONETARY' ? 'PAYROLL' : 'MANUAL',
        sortOrder: i,
        etaDays: randInt(3, 21),
      },
    });
  }

  // Café menu — instant voucher, no approval, daily-limited (note 3).
  for (const [i, c] of CAFE_ITEMS.entries()) {
    await prisma.reward.upsert({
      where: { slug: c.slug },
      update: {},
      create: {
        slug: c.slug,
        title: { en: c.en, fa: c.fa },
        description: {
          en: `${c.en} at the company café. Show the QR at the counter.`,
          fa: `${c.fa} در کافه شرکت. کد را در صندوق نشان دهید.`,
        },
        cost: c.cost,
        category: 'CAFE',
        stock: null,
        isActive: true,
        requiresApproval: false,
        fulfillmentType: 'INSTANT_VOUCHER',
        dailyLimitPerUser: c.daily,
        voucherTtlMinutes: CAFE_DEFAULTS.voucherTtlMinutes,
        sortOrder: i,
        etaDays: 0,
      },
    });
  }

  // Vendors, and the attribution of every reward we actually know the supplier of.
  // `custom-request` is deliberately left unattributed: "Something Else (ask us)" has
  // no supplier until somebody asks.
  for (const [i, v] of VENDORS.entries()) {
    const vendor = await prisma.vendor.upsert({
      where: { slug: v.slug },
      update: {},
      create: {
        slug: v.slug,
        name: { en: v.en, fa: v.fa },
        description: { en: v.descEn, fa: v.descFa },
        contactEmail: v.contactEmail,
        sortOrder: i,
        defaultFulfillmentType: v.defaultFulfillmentType,
        defaultRequiresApproval: v.defaultRequiresApproval,
        defaultVoucherTtlMinutes: v.defaultVoucherTtlMinutes,
      },
    });

    // updateMany, so re-running never overwrites an attribution an admin changed by
    // hand — it only fills in rewards that are still unattributed.
    if (v.matchCategory !== null) {
      await prisma.reward.updateMany({
        where: { category: v.matchCategory, vendorId: null },
        data: { vendorId: vendor.id },
      });
    }
    if (v.rewardSlugs.length > 0) {
      await prisma.reward.updateMany({
        where: { slug: { in: [...v.rewardSlugs] }, vendorId: null },
        data: { vendorId: vendor.id },
      });
    }
  }
  const unattributed = await prisma.reward.count({ where: { vendorId: null } });
  console.log(`  vendors: ${VENDORS.length} (${unattributed} reward(s) left unattributed)`);

  for (const b of BADGES) {
    await prisma.badge.upsert({
      where: { slug: b.slug },
      update: {},
      create: { slug: b.slug, title: { en: b.en, fa: b.en }, icon: b.icon, tier: b.tier as never, criteria: b.criteria },
    });
  }

  // Seasons are quarterly. The pair cap is scoped per season, so historical
  // recognitions need the season that actually contained them — otherwise every
  // recognition ever sent would share one cap and old data would look colluded.
  const SEASONS = [
    { id: '019fd400-0000-7000-8000-000000000001', name: 'Q1 2026', startsAt: new Date('2026-01-01T00:00:00Z'), endsAt: new Date('2026-03-31T23:59:59Z') },
    { id: '019fd400-0000-7000-8000-000000000002', name: 'Q2 2026', startsAt: new Date('2026-04-01T00:00:00Z'), endsAt: new Date('2026-06-30T23:59:59Z') },
    { id: '019fd400-0000-7000-8000-000000000003', name: 'Q3 2026', startsAt: new Date('2026-07-01T00:00:00Z'), endsAt: new Date('2026-09-30T23:59:59Z') },
  ];
  for (const s of SEASONS) {
    await prisma.season.upsert({
      where: { id: s.id },
      update: {},
      create: { ...s, isActive: s.name === 'Q3 2026' },
    });
  }
  const seasonIdFor = (at: Date): string =>
    SEASONS.find((s) => at >= s.startsAt && at <= s.endsAt)?.id ?? SEASONS[SEASONS.length - 1]!.id;

  // Business rules live in Setting so admins can change them at runtime; the env
  // values are only a bootstrap. Anything reading these constants in a request path
  // instead of reading Setting would make the admin panel silently ineffective.
  const settings: Record<string, unknown> = {
    'allowance.monthlyAmount': ALLOWANCE_DEFAULTS.monthlyAmount,
    'allowance.rollover': ALLOWANCE_DEFAULTS.rollover,
    'recognition.minAmount': RECOGNITION_RULES.minAmount,
    'recognition.maxAmount': RECOGNITION_RULES.maxAmount,
    'recognition.maxPerDay': RECOGNITION_RULES.maxPerDay,
    'recognition.maxPerRecipientPerMonth': RECOGNITION_RULES.maxPerRecipientPerMonth,
    // Read by the send endpoint on every request through makeSendRecognitionSchema.
    // These were previously served from the service's own fallback because no row
    // existed, which meant the admin panel showed a value nobody had ever written.
    'recognition.messageMinLength': RECOGNITION_RULES.messageMinLength,
    'recognition.messageMaxLength': RECOGNITION_RULES.messageMaxLength,
    'recognition.maxTags': RECOGNITION_RULES.maxTags,
    'antiTrading.enabled': ANTI_TRADING_DEFAULTS.enabled,
    'antiTrading.pairSpendableCapPerSeason': ANTI_TRADING_DEFAULTS.pairSpendableCapPerSeason,
    'antiTrading.reciprocityReviewScore': ANTI_TRADING_DEFAULTS.reciprocityReviewScore,
    'antiTrading.reciprocityMinExchanges': ANTI_TRADING_DEFAULTS.reciprocityMinExchanges,
    'cafe.voucherTtlMinutes': CAFE_DEFAULTS.voucherTtlMinutes,
    // Feature 7 — company-funded celebration grants. Amounts are admin-editable at
    // runtime; these only bootstrap the row. Setting an amount to 0 announces the
    // celebration without paying for it.
    'celebration.enabled': CELEBRATION_DEFAULTS.enabled,
    'celebration.birthdayGrantAmount': CELEBRATION_DEFAULTS.birthdayGrantAmount,
    'celebration.anniversaryBaseAmount': CELEBRATION_DEFAULTS.anniversaryBaseAmount,
    'celebration.anniversaryPerYearAmount': CELEBRATION_DEFAULTS.anniversaryPerYearAmount,
    // Milestone overrides beat the base+perYear formula, e.g. { "5": 1000 }.
    'celebration.anniversaryYearTable': { '5': 1000, '10': 2500 },
    'cafe.voucherCodeLength': CAFE_DEFAULTS.voucherCodeLength,
    // Feature 9. The company-wide k-anonymity floor; a survey may be stricter than
    // this but never looser, and its own floor is snapshotted at creation.
    'survey.minResponsesToReveal': SURVEY_DEFAULTS.minResponsesToReveal,
  };
  for (const [key, value] of Object.entries(settings)) {
    await prisma.setting.upsert({
      where: { key },
      update: {},
      create: { key, value: value as never },
    });
  }
  console.log(`  tags: ${TAGS.length}  rewards: ${REWARDS.length}  badges: ${BADGES.length}`);

  // 4. Allowance periods, wallets, recognitions, ledger ───────────────────────
  const tagIds = [...tagIdBySlug.values()];
  let recognitionsMade = 0;

  // Periods are JALALI months. `year`/`month` are plain integers, so this is a
  // change of meaning rather than of schema — but a database seeded with
  // Gregorian keys and one seeded with Jalali keys must never be mixed, which is
  // why `pnpm db:seed` runs after a reset.
  const TZ = 'Asia/Tehran';
  const current = currentPeriodKey(NOW, TZ);
  for (let back = PERIOD_COUNT - 1; back >= 0; back--) {
    // Walk backwards through Jalali months, borrowing across Nowruz.
    const monthsBack = current.month - 1 - back;
    const year = current.year + Math.floor(monthsBack / 12);
    const month = ((monthsBack % 12) + 12) % 12 + 1;
    const { opensAt, closesAt } = jalaliMonthBounds(year, month, TZ);
    const isCurrent = back === 0;

    const period = await prisma.allowancePeriod.upsert({
      where: { year_month: { year, month } },
      update: {},
      create: {
        year, month,
        defaultAmount: ALLOWANCE_DEFAULTS.monthlyAmount,
        opensAt, closesAt, status: isCurrent ? 'OPEN' : 'CLOSED',
        closedAt: isCurrent ? null : closesAt,
        rollover: ALLOWANCE_DEFAULTS.rollover,
      },
    });

    // Grant: giving resets to the allowance each period (it does not roll over).
    for (const userId of users) {
      giving.set(userId, 0);
      post(userId, 'GIVING', 'MONTHLY_GRANT', ALLOWANCE_DEFAULTS.monthlyAmount, opensAt,
        { refType: 'AllowancePeriod', refId: period.id }, period.id);
    }

    // Recognitions spread across this period.
    const quota = Math.round(TARGET_RECOGNITIONS / PERIOD_COUNT);
    const windowEnd = isCurrent ? NOW : closesAt;
    for (let i = 0; i < quota; i++) {
      const senderId = pick(users);
      const receiverId = pick(users);
      if (receiverId === senderId) continue; // never self-send (§5, DB-enforced)

      const amount = pick([5, 10, 10, 25, 25, 25, 50, 50, 100]);
      if ((giving.get(senderId) ?? 0) < amount) continue; // cannot exceed allowance

      const chosenTags = pickN(tagIds, randInt(1, 3));
      const bestBps = Math.max(...chosenTags.map((t) => tagBps.get(t) ?? 10000));
      const credited = applyMultiplier(amount, bestBps);
      const bonus = credited - amount;

      const createdAt = new Date(
        opensAt.getTime() + rand() * (windowEnd.getTime() - opensAt.getTime()),
      );

      // ── The anti-trading rule (note 1) ──────────────────────────────────────
      // Only the first N Kudos from any ONE colleague per season become spendable.
      // The recognition itself is unaffected: full amount, visible on the feed,
      // counts as appreciation. Only the wallet credit is capped, which is what
      // removes the incentive to trade.
      const seasonId = seasonIdFor(createdAt);
      const pairKey = `${receiverId}:${senderId}:${seasonId}`;
      const alreadySpendable = pairSpendable.get(pairKey) ?? 0;
      const faceValue = amount + bonus;
      const { spendable, forfeited } = applyPairCap({
        faceValue,
        alreadySpendable,
        cap: ANTI_TRADING_DEFAULTS.pairSpendableCapPerSeason,
      });
      pairSpendable.set(pairKey, alreadySpendable + spendable);

      const rec = await prisma.recognition.create({
        data: {
          senderId, receiverId, amount, bonusAmount: bonus, multiplierBps: bestBps,
          spendableAmount: spendable, forfeitedAmount: forfeited,
          message: pick(MESSAGES),
          visibility: rand() < 0.06 ? 'PRIVATE' : 'PUBLIC',
          createdAt,
          reactionCount: 0, commentCount: 0,
          tags: { create: chosenTags.map((tagId) => ({ tagId, multiplierBps: tagBps.get(tagId) ?? 10000 })) },
        },
      });

      // RECEIVE is always posted at face value and the cap claws back the excess,
      // so SEND and RECEIVE still reconcile exactly and the forfeit is auditable
      // rather than being a silent non-credit.
      post(senderId, 'GIVING', 'SEND', -amount, createdAt, { refType: 'Recognition', refId: rec.id }, period.id);
      post(receiverId, 'EARNED', 'RECEIVE', amount, createdAt, { refType: 'Recognition', refId: rec.id }, period.id);
      if (bonus > 0) {
        post(receiverId, 'EARNED', 'BONUS', bonus, createdAt, { refType: 'Recognition', refId: rec.id }, period.id);
      }
      if (forfeited > 0) {
        post(receiverId, 'EARNED', 'PAIR_CAP_FORFEIT', -forfeited, createdAt,
          { refType: 'Recognition', refId: rec.id }, period.id);
      }

      pairRows.set(pairKey, {
        receiverId, senderId, seasonId,
        receivedTotal: (pairRows.get(pairKey)?.receivedTotal ?? 0) + faceValue,
        spendableTotal: (pairRows.get(pairKey)?.spendableTotal ?? 0) + spendable,
        forfeitedTotal: (pairRows.get(pairKey)?.forfeitedTotal ?? 0) + forfeited,
        recognitionCount: (pairRows.get(pairKey)?.recognitionCount ?? 0) + 1,
        firstAt: pairRows.get(pairKey)?.firstAt ?? createdAt,
        lastAt: createdAt,
      });
      recognitionsMade++;
    }

    // Close the period: unused giving allowance expires (§1 — no rollover).
    if (!isCurrent) {
      for (const userId of users) {
        const left = giving.get(userId) ?? 0;
        if (left > 0) {
          post(userId, 'GIVING', 'EXPIRY', -left, closesAt,
            { refType: 'AllowancePeriod', refId: period.id }, period.id);
        }
      }
    }

    // Wallet snapshot for this period, derived from the ledger.
    for (const userId of users) {
      const lifetimeGiven = ledgerRows
        .filter((r) => r.userId === userId && r.type === 'SEND')
        .reduce((s, r) => s - r.delta, 0);
      const lifetimeEarned = ledgerRows
        .filter((r) => r.userId === userId && (r.type === 'RECEIVE' || r.type === 'BONUS'))
        .reduce((s, r) => s + r.delta, 0);

      await prisma.wallet.upsert({
        where: { userId_periodId: { userId, periodId: period.id } },
        update: {
          givingBalance: giving.get(userId) ?? 0,
          earnedBalance: earned.get(userId) ?? 0,
          lifetimeGiven, lifetimeEarned,
        },
        create: {
          userId, periodId: period.id,
          givingBalance: giving.get(userId) ?? 0,
          earnedBalance: earned.get(userId) ?? 0,
          lifetimeGiven, lifetimeEarned,
        },
      });
    }
    console.log(`  period ${period.year}-${String(period.month).padStart(2, '0')} ${isCurrent ? '(open)' : '(closed)'} — ${recognitionsMade} recognitions so far`);
  }

  // 5. Ledger — written last, in one batch, in chronological order.
  ledgerRows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  await prisma.ledgerEntry.createMany({ data: ledgerRows as never, skipDuplicates: true });
  ledgerWatermark = ledgerRows.length;
  console.log(`  ledger entries: ${ledgerRows.length}`);

  // 5b. Pair credit rows — the durable state behind the anti-trading cap.
  await prisma.pairCredit.createMany({ data: [...pairRows.values()] as never, skipDuplicates: true });
  const capped = [...pairRows.values()].filter((p) => p.forfeitedTotal > 0).length;
  console.log(`  pair credits: ${pairRows.size} (${capped} hit the per-colleague cap)`);

  // 6. Café: an operator account plus a few real voucher lifecycles, so the counter
  //    screen and "my redemptions" both have something to render.
  await seedCafe(users);

  // 6a. A closed survey with real responses so the results screen has something to
  //     render, and an open one so the response form does.
  await seedSurveys(users);

  // 6b. Somebody who can actually open the admin panel.
  await seedLocalAdmin();

  // 6. Reactions and comments on recent public recognitions.
  const recent = await prisma.recognition.findMany({
    where: { visibility: 'PUBLIC' }, orderBy: { createdAt: 'desc' }, take: 120, select: { id: true },
  });
  let reactions = 0;
  for (const r of recent) {
    for (const userId of pickN(users, randInt(0, 6))) {
      try {
        await prisma.reaction.create({ data: { recognitionId: r.id, userId, emoji: pick(['🎉', '👏', '🔥', '❤️']) } });
        reactions++;
      } catch { /* duplicate emoji from the same person — unique constraint, expected */ }
    }
    await prisma.recognition.update({
      where: { id: r.id },
      data: { reactionCount: await prisma.reaction.count({ where: { recognitionId: r.id } }) },
    });
  }
  console.log(`  reactions: ${reactions}`);

  await verify();
}

/**
 * Café fixtures: the counter operator, plus vouchers in all three meaningful
 * states — burned, live, and expired-unburned — so every branch of the counter UI
 * and the expiry sweep has real data behind it.
 */
/**
 * A dedicated local administrator, so a fresh development environment has somebody
 * who can open the admin panel at all.
 *
 * Without this the entire feature-3 surface is unreachable locally: roles come from
 * AD group mappings, a fresh database has no mappings, and every user parsed from the
 * directory fixture is a plain EMPLOYEE. You would boot the API, sign in, and get 403
 * on every admin route with nothing on screen explaining why.
 *
 * A SEPARATE ACCOUNT, NOT A REAL PERSON'S. Granting admin to "whichever directory
 * user sorts first" hands it to an arbitrary colleague — and in this directory that
 * happens to be the temporary account the LDAP bind uses, which is precisely the
 * account that must not accumulate privileges. Same reasoning as `cafe.counter`: a
 * capability that is not a person gets its own login.
 *
 * GRANTED AS A `RoleOverride`, NOT BY WRITING `User.roles`, because the nightly sync
 * writes group-derived roles back onto the User row — a role set directly there would
 * survive until the first sync and then vanish, which is a baffling way to lose
 * access. This is also the same mechanism an admin would use through the API, so the
 * seed demonstrates the intended path rather than a shortcut nobody can repeat.
 *
 * Development data. In a real deployment the first admin is granted by mapping an AD
 * group, and this account is deactivated.
 */
async function seedLocalAdmin() {
  const admin = await prisma.user.upsert({
    where: { samAccountName: 'kudora.admin' },
    update: {},
    create: {
      ldapUid: 'seed-guid-kudora-admin',
      samAccountName: 'kudora.admin',
      distinguishedName: 'uid=kudora.admin,ou=service,dc=kudora,dc=local',
      displayName: 'Kudora Administrator',
      email: null,
      locale: 'en',
      joinedAt: NOW,
      // Not a person: no allowance, no leaderboard, nothing to celebrate.
      hideFromLeaderboard: true,
      isServiceAccount: true,
      showBirthday: false,
    },
  });

  for (const role of ['SUPER_ADMIN', 'HR_ADMIN'] as const) {
    await prisma.roleOverride.upsert({
      where: { userId_role: { userId: admin.id, role } },
      update: {},
      create: {
        userId: admin.id,
        role,
        reason: 'Development seed: the first administrator, before any AD group is mapped.',
        // Self-granted, because there is nobody else yet. Recorded honestly rather
        // than attributed to an invented system account.
        grantedBy: admin.id,
      },
    });
  }

  console.log('  local admin: kudora.admin — SUPER_ADMIN, HR_ADMIN (dev-login only)');
}

/**
 * Two surveys: one open for answering, one closed and awaiting scoring.
 *
 * The closed one has 12 responses against a floor of 5, deliberately — a fixture
 * that sits below the floor would only ever exercise the withheld state, which is
 * the one view needing the least design attention.
 */
async function seedSurveys(users: string[]) {
  if ((await prisma.survey.count()) > 0) return;

  const admin = users[0];
  if (admin === undefined) return;

  const realNow = new Date();

  await prisma.survey.create({
    data: {
      slug: 'pulse-august',
      title: { en: 'August pulse', fa: 'نبض مرداد' },
      description: {
        en: 'Four questions, two minutes. Your answers are pseudonymous: we store who responded so nobody votes twice and so you can change your mind, but no one is ever shown who said what — administrators see totals only, and only above five responses.',
        fa: 'چهار پرسش، دو دقیقه. پاسخ‌ها با نام مستعار ثبت می‌شوند: می‌دانیم چه کسی پاسخ داده تا کسی دوبار رأی ندهد و بتوانید نظرتان را تغییر دهید، اما هرگز به کسی نشان داده نمی‌شود چه کسی چه گفته است — مدیران فقط جمع‌بندی را می‌بینند، آن هم تنها بالای پنج پاسخ.',
      },
      cadence: 'MONTHLY',
      status: 'OPEN',
      opensAt: new Date(realNow.getTime() - 2 * 864e5),
      closesAt: new Date(realNow.getTime() + 12 * 864e5),
      minResponsesToReveal: SURVEY_DEFAULTS.minResponsesToReveal,
      createdBy: admin,
      questions: {
        create: [
          { kind: 'SCALE', prompt: { en: 'How supported did you feel this month?', fa: 'این ماه چقدر احساس پشتیبانی کردید؟' }, options: { min: 1, max: 5 }, sortOrder: 0 },
          { kind: 'SCALE', prompt: { en: 'How clear were your priorities?', fa: 'اولویت‌هایتان چقدر روشن بود؟' }, options: { min: 1, max: 5 }, sortOrder: 1 },
          { kind: 'PEER_NOMINATION', prompt: { en: 'Who helped you most?', fa: 'چه کسی بیشترین کمک را کرد؟' }, required: false, sortOrder: 2 },
          { kind: 'TEXT', prompt: { en: 'Anything else?', fa: 'چیز دیگری هست؟' }, required: false, sortOrder: 3 },
        ],
      },
    },
  });

  const scored = await prisma.survey.create({
    data: {
      slug: 'pulse-july',
      title: { en: 'July pulse', fa: 'نبض تیر' },
      description: { en: 'Last month\u2019s pulse.', fa: 'نبض ماه گذشته.' },
      cadence: 'MONTHLY',
      status: 'CLOSED',
      opensAt: new Date(realNow.getTime() - 40 * 864e5),
      closesAt: new Date(realNow.getTime() - 10 * 864e5),
      minResponsesToReveal: SURVEY_DEFAULTS.minResponsesToReveal,
      createdBy: admin,
      questions: {
        create: [
          { kind: 'SCALE', prompt: { en: 'How supported did you feel?', fa: 'چقدر احساس پشتیبانی کردید؟' }, options: { min: 1, max: 5 }, sortOrder: 0 },
          { kind: 'PEER_NOMINATION', prompt: { en: 'Who helped you most?', fa: 'چه کسی بیشترین کمک را کرد؟' }, required: false, sortOrder: 1 },
        ],
      },
    },
    include: { questions: true },
  });

  const scale = scored.questions.find((q) => q.kind === 'SCALE');
  const nomination = scored.questions.find((q) => q.kind === 'PEER_NOMINATION');
  const responders = users.slice(0, 12);

  for (const [i, userId] of responders.entries()) {
    // Truncated to the hour, exactly as the service does — a precise timestamp
    // plus a small team is a re-identification vector (ADR-0005).
    const submittedAt = new Date(realNow.getTime() - (12 - i) * 864e5);
    submittedAt.setUTCMinutes(0, 0, 0);

    const response = await prisma.surveyResponse.create({
      data: { surveyId: scored.id, responderId: userId, submittedAt },
    });

    if (scale) {
      await prisma.surveyAnswer.create({
        data: { responseId: response.id, questionId: scale.id, valueInt: randInt(3, 5) },
      });
    }
    if (nomination) {
      /**
       * Nominations CONCENTRATE on a few people, as real ones do.
       *
       * The first version of this fixture nominated `(i + 3) % 12`, which gave all
       * twelve people exactly one nomination — so everyone tied and the
       * tie-inclusion rule correctly awarded "Most Helpful" to the entire company.
       * The rule was right and the fixture was nonsense, which is a good way to
       * ship a screen nobody notices is wrong.
       */
      const favourites = responders.slice(0, 3);
      const subject = favourites[i % favourites.length]!;
      if (subject !== userId) {
        await prisma.surveyAnswer.create({
          data: { responseId: response.id, questionId: nomination.id, subjectUserId: subject },
        });
      }
    }
  }

  console.log(`  surveys: 2 (1 open, 1 closed with ${responders.length} responses awaiting scoring)`);
}

async function seedCafe(users: string[]) {
  const operator = await prisma.user.upsert({
    where: { samAccountName: 'cafe.counter' },
    update: { roles: ['CAFE_OPERATOR'] },
    create: {
      ldapUid: 'seed-guid-cafe-counter',
      samAccountName: 'cafe.counter',
      distinguishedName: 'uid=cafe.counter,ou=service,dc=kudora,dc=local',
      displayName: 'Café Counter',
      email: null,
      // Least privilege: burn vouchers, nothing else. It runs on a shared device.
      roles: ['CAFE_OPERATOR'],
      locale: 'fa',
      joinedAt: NOW,
      // Not a person: no leaderboard, no allowance, and — since feature 8 — no
      // birthday gift and no anniversary announcement either.
      hideFromLeaderboard: true,
      isServiceAccount: true,
    },
  });

  const cafeRewards = await prisma.reward.findMany({ where: { category: 'CAFE' } });
  if (cafeRewards.length === 0) return;


  const dayKey = NOW.toISOString().slice(0, 10);
  let burned = 0;
  let live = 0;
  let expired = 0;
  /** Open (issued, unburned, unexpired) holds per user — the display-only figure. */
  const openHolds = new Map<string, number>();

  // Only users who can actually afford it — a redemption that outruns the balance
  // would contradict the ledger.
  const affluent = users.filter((u) => (earned.get(u) ?? 0) >= 120).slice(0, 24);

  for (const [i, userId] of affluent.entries()) {
    const reward = cafeRewards[i % cafeRewards.length]!;
    const kind = i % 4 === 3 ? 'expired' : i % 3 === 0 ? 'live' : 'burned';

    // Vouchers are the one fixture that CANNOT use the fixed NOW: a voucher is
    // live or dead relative to real wall-clock time, and seeding "live" ones
    // against a NOW hours in the past produced only expired vouchers — leaving the
    // café counter screen with nothing to test against.
    const realNow = new Date();
    const issuedAt =
      kind === 'live'
        ? new Date(realNow.getTime() - randInt(1, 4) * 60_000) // issued minutes ago
        : kind === 'expired'
          ? new Date(realNow.getTime() - 3 * 3600_000)
          : new Date(realNow.getTime() - randInt(20, 90) * 60_000);
    const expiresAt = voucherExpiresAt(issuedAt, reward.voucherTtlMinutes);

    const redemption = await prisma.redemption.create({
      data: {
        userId,
        rewardId: reward.id,
        cost: reward.cost,
        // No approval step for café items — a coffee that needs sign-off is not a
        // coffee. It goes straight to APPROVED, then FULFILLED when burned.
        status: kind === 'burned' ? 'FULFILLED' : 'APPROVED',
        quarterKey: '2026-Q3',
        dayKey,
        createdAt: issuedAt,
        approvedAt: issuedAt,
        fulfilledAt: kind === 'burned' ? new Date(issuedAt.getTime() + 4 * 60_000) : null,
      },
    });

    await prisma.redemptionVoucher.create({
      data: {
        redemptionId: redemption.id,
        code: generateVoucherCode(CAFE_DEFAULTS.voucherCodeLength, rand),
        expiresAt,
        redeemedAt: kind === 'burned' ? new Date(issuedAt.getTime() + 4 * 60_000) : null,
        redeemedById: kind === 'burned' ? operator.id : null,
        createdAt: issuedAt,
      },
    });

    // Coins: held at issue, spent on burn, released on expiry.
    post(userId, 'EARNED', 'REDEEM_HOLD', -reward.cost, issuedAt,
      { refType: 'Redemption', refId: redemption.id });

    if (kind === 'burned') {
      // Zero-delta transition closing the hold — the coins already left on hold.
      post(userId, 'EARNED', 'REDEEM', 0, new Date(issuedAt.getTime() + 4 * 60_000),
        { refType: 'Redemption', refId: redemption.id });
      burned++;
    } else if (kind === 'expired') {
      post(userId, 'EARNED', 'REFUND', reward.cost, expiresAt,
        { refType: 'Redemption', refId: redemption.id });
      await prisma.redemption.update({
        where: { id: redemption.id },
        data: { status: 'CANCELLED', cancelledAt: expiresAt, decisionNote: 'Voucher expired unclaimed' },
      });
      expired++;
    } else {
      openHolds.set(userId, (openHolds.get(userId) ?? 0) + reward.cost);
      live++;
    }
  }

  /**
   * Settlement: the café earns what was burned at it, and gets an account and a
   * member of staff so the payout flow is reachable on a fresh database.
   *
   * The credits are posted from the burns just made rather than invented, so the
   * supplier balance the demo starts with is one the ledger can actually explain
   * — which is the property the whole feature rests on.
   */
  const cafeVendor = await prisma.vendor.findUnique({ where: { slug: 'company-cafe' } });
  if (cafeVendor !== null) {
    await prisma.vendor.update({
      where: { id: cafeVendor.id },
      data: {
        bankAccountHolder: 'کافهٔ شرکت',
        // A syntactically valid Sheba with correct check digits, belonging to
        // nobody: it is a demo value, and one that fails validation would make the
        // seeded database unable to demonstrate the feature it exists to show.
        bankIban: 'IR820540102680020817909002',
        bankName: 'بانک ملت',
      },
    });

    await prisma.vendorOperator.upsert({
      where: { vendorId_userId: { vendorId: cafeVendor.id, userId: operator.id } },
      create: { vendorId: cafeVendor.id, userId: operator.id },
      update: {},
    });

    const burnedHere = await prisma.redemption.findMany({
      where: { status: 'FULFILLED', reward: { vendorId: cafeVendor.id } },
      select: { id: true, cost: true, fulfilledAt: true },
      orderBy: { fulfilledAt: 'asc' },
    });

    let vendorBalance = 0;
    const vendorRows = burnedHere.map((r) => {
      vendorBalance += r.cost;
      return {
        vendorId: cafeVendor.id,
        type: 'SALE' as const,
        delta: r.cost,
        balanceAfter: vendorBalance,
        refType: 'Redemption',
        refId: r.id,
        createdAt: r.fulfilledAt ?? NOW,
      };
    });
    if (vendorRows.length > 0) {
      await prisma.vendorLedgerEntry.createMany({ data: vendorRows });
      await prisma.vendor.update({
        where: { id: cafeVendor.id },
        data: { coinBalance: vendorBalance },
      });
    }
    console.log(`  café settlement: ${vendorRows.length} sale(s), balance ${vendorBalance}`);
  }

  // These entries were posted after the main batch, so write them now.
  const tail = ledgerRows.slice(ledgerWatermark);
  if (tail.length > 0) {
    await prisma.ledgerEntry.createMany({ data: tail as never, skipDuplicates: true });
  }

  // Wallet snapshots must reflect the café spending too.
  //
  // heldBalance is DISPLAY ONLY — the sum of open holds, for showing "60ᵏ pending at
  // the café". It is NOT subtracted from earnedBalance: REDEEM_HOLD already debited
  // EARNED, so earnedBalance is the spendable figure. Previously this was left at 0,
  // which made the column meaningless and let the schema comment drift into claiming
  // the opposite.
  const openPeriod = await prisma.allowancePeriod.findFirst({ where: { status: 'OPEN' } });
  if (openPeriod) {
    for (const userId of affluent) {
      await prisma.wallet.update({
        where: { userId_periodId: { userId, periodId: openPeriod.id } },
        data: {
          earnedBalance: earned.get(userId) ?? 0,
          heldBalance: openHolds.get(userId) ?? 0,
        },
      });
    }
  }

  console.log(`  café: ${cafeRewards.length} menu items, vouchers -> ${burned} burned, ${live} live, ${expired} expired`);
}

/** Proves the seed did not break the invariants it claims to hold. */
async function verify() {
  console.log('\nVerifying ledger integrity…');
  const sends = await prisma.ledgerEntry.aggregate({ _sum: { delta: true }, where: { type: 'SEND' } });
  const receives = await prisma.ledgerEntry.aggregate({ _sum: { delta: true }, where: { type: 'RECEIVE' } });
  const sent = -(sends._sum.delta ?? 0);
  const received = receives._sum.delta ?? 0;
  console.log(`  SEND total ${sent}ᵏ  vs  RECEIVE total ${received}ᵏ  ->  ${sent === received ? 'BALANCED' : 'MISMATCH'}`);
  if (sent !== received) throw new Error('coin conservation violated: SEND != RECEIVE');

  // Every wallet balance must equal the ledger that produced it.
  const drift = await prisma.$queryRawUnsafe<{ count: bigint }[]>(`
    SELECT count(*)::bigint AS count
    FROM "Wallet" w
    JOIN (
      SELECT "userId", sum(delta) FILTER (WHERE wallet = 'EARNED') AS earned
      FROM "LedgerEntry" GROUP BY "userId"
    ) l ON l."userId" = w."userId"
    JOIN "AllowancePeriod" p ON p.id = w."periodId"
    WHERE p.status = 'OPEN' AND w."earnedBalance" <> COALESCE(l.earned, 0)
  `);
  const drifted = Number(drift[0]?.count ?? 0);
  console.log(`  wallets drifting from ledger (current period): ${drifted} -> ${drifted === 0 ? 'OK' : 'DRIFT'}`);
  if (drifted !== 0) throw new Error('wallet balances do not match the ledger');

  // ── The anti-trading guarantee (note 1) ───────────────────────────────────
  const cap = ANTI_TRADING_DEFAULTS.pairSpendableCapPerSeason;
  const overCap = await prisma.pairCredit.count({ where: { spendableTotal: { gt: cap } } });
  console.log(`  pair credits above the ${cap}ᵏ per-colleague cap: ${overCap} -> ${overCap === 0 ? 'OK' : 'BREACH'}`);
  if (overCap !== 0) throw new Error('pair cap breached: a colleague credited beyond the cap');

  // Forfeits recorded on recognitions must match the ledger exactly.
  const recForfeit = await prisma.recognition.aggregate({ _sum: { forfeitedAmount: true } });
  const ledgerForfeit = await prisma.ledgerEntry.aggregate({
    _sum: { delta: true }, where: { type: 'PAIR_CAP_FORFEIT' },
  });
  const rf = recForfeit._sum.forfeitedAmount ?? 0;
  const lf = -(ledgerForfeit._sum.delta ?? 0);
  console.log(`  forfeited: recognitions ${rf}ᵏ vs ledger ${lf}ᵏ -> ${rf === lf ? 'MATCHED' : 'MISMATCH'}`);
  if (rf !== lf) throw new Error('forfeited amounts do not match the ledger');

  // heldBalance must equal the sum of OPEN holds — it is derived, not free-floating.
  // Previously this column was always 0 while 24 holds existed, and nothing noticed.
  const heldDrift = await prisma.$queryRawUnsafe<{ count: bigint }[]>(`
    SELECT count(*)::bigint AS count
    FROM "Wallet" w
    JOIN "AllowancePeriod" p ON p.id = w."periodId" AND p.status = 'OPEN'
    LEFT JOIN (
      SELECT r."userId", sum(r.cost) AS open_held
      FROM "Redemption" r
      JOIN "RedemptionVoucher" v ON v."redemptionId" = r.id
      WHERE v."redeemedAt" IS NULL AND v."expiresAt" > now()
      GROUP BY r."userId"
    ) h ON h."userId" = w."userId"
    WHERE w."heldBalance" <> COALESCE(h.open_held, 0)
  `);
  const hd = Number(heldDrift[0]?.count ?? 0);
  console.log(`  wallets whose heldBalance <> open holds: ${hd} -> ${hd === 0 ? 'OK' : 'DRIFT'}`);
  if (hd !== 0) throw new Error('heldBalance does not match open redemption holds');

  // No voucher may be burned twice — the café double-spend guarantee (note 3).
  const doubleBurn = await prisma.$queryRawUnsafe<{ count: bigint }[]>(`
    SELECT count(*)::bigint AS count FROM (
      SELECT "redemptionId" FROM "RedemptionVoucher"
      WHERE "redeemedAt" IS NOT NULL GROUP BY "redemptionId" HAVING count(*) > 1
    ) s
  `);
  const db = Number(doubleBurn[0]?.count ?? 0);
  console.log(`  vouchers burned more than once: ${db} -> ${db === 0 ? 'OK' : 'DOUBLE SPEND'}`);
  if (db !== 0) throw new Error('a voucher was burned more than once');

  // Every café spend must be backed by a hold.
  const unbacked = await prisma.$queryRawUnsafe<{ count: bigint }[]>(`
    SELECT count(*)::bigint AS count
    FROM "LedgerEntry" r
    WHERE r.type = 'REDEEM'
      AND NOT EXISTS (
        SELECT 1 FROM "LedgerEntry" h
        WHERE h.type = 'REDEEM_HOLD' AND h."refId" = r."refId" AND h."userId" = r."userId"
      )
  `);
  const ub = Number(unbacked[0]?.count ?? 0);
  console.log(`  redemptions spent without a hold: ${ub} -> ${ub === 0 ? 'OK' : 'UNBACKED'}`);
  if (ub !== 0) throw new Error('a redemption was spent without a matching hold');
}

main()
  .then(async () => {
    // The re-run guard returns rather than throwing — a stack trace would bury the
    // one line telling you to reset. Without this check the epilogue would still
    // print "Seed complete" over the top of it.
    if (process.exitCode) {
      await prisma.$disconnect();
      return;
    }

    const counts = {
      users: await prisma.user.count(),
      recognitions: await prisma.recognition.count(),
      ledger: await prisma.ledgerEntry.count(),
      tags: await prisma.tag.count(),
      rewards: await prisma.reward.count(),
      periods: await prisma.allowancePeriod.count(),
    };
    console.log('\nSeed complete:', counts);
    await prisma.$disconnect();
  })
  .catch(async (e: unknown) => {
    console.error('\nSeed failed:', e);
    await prisma.$disconnect();
    process.exit(1);
  });
