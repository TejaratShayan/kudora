import { DEPARTMENTS, fromJalali, toJalali } from '@kudora/shared';

import type {
  AllowancePeriodDto,
  DepartmentSummary,
  LeaderboardRow,
  MeBundle,
  NotificationDto,
  RecognitionDto,
  RewardCategory,
  RewardDto,
  SurveyDto,
  TagDto,
  UserBadgeDto,
  UserDetail,
  UserSummary,
  VendorDto,
  WalletDto,
} from '../types';

/**
 * Mock fixtures.
 *
 * The backend is being built in parallel and does not exist yet, so every
 * component in this app is developed against this file. Two rules kept it
 * honest:
 *
 *   1. Shapes come from `../types`, which mirrors the Prisma schema. Nothing
 *      here is a shape a real response could not have.
 *   2. The *distribution* mirrors the measured directory, not a demo: 89% of
 *      these people have no photo, some have no title, some have no department,
 *      names run from 9 to 27 characters, and one recognition is capped by the
 *      anti-trading rule so that path is visible in development rather than in
 *      production.
 */

/** uuidv7-shaped so nothing accidentally depends on id format. */
const id = (n: number, kind: string): string =>
  `0192f3a1-${kind}-7000-8000-${String(n).padStart(12, '0')}`;

const dept = (slug: string): DepartmentSummary => {
  const d = DEPARTMENTS.find((x) => x.slug === slug);
  if (!d) throw new Error(`unknown department fixture: ${slug}`);
  return { id: id(d.sortOrder, 'dept'), slug: d.slug, name: d.name };
};

/**
 * Two of eighteen have a photo (11%). They are inline SVG data URIs so the
 * <img> branch of Avatar is genuinely exercised offline — a mock that always
 * falls back never tests the fallback boundary.
 */
const photo = (hex: string, glyph: string): string =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="${hex}"/><circle cx="32" cy="25" r="12" fill="rgba(255,255,255,.22)"/><ellipse cx="32" cy="58" rx="20" ry="14" fill="rgba(255,255,255,.22)"/><text x="32" y="60" font-size="9" text-anchor="middle" fill="rgba(255,255,255,.55)">${glyph}</text></svg>`,
  )}`;

interface Seed {
  n: number;
  name: string;
  sam: string;
  title: string | null;
  dept: string | null;
  photo?: string;
}

const SEEDS: Seed[] = [
  { n: 1, name: 'امین علیزاده', sam: 'a.alizadeh', title: 'Frontend Engineer', dept: 'development' },
  {
    n: 2,
    name: 'نیما شفیعی‌نژاد',
    sam: 'n.shafieinejad',
    title: 'Backend Engineer',
    dept: 'development',
  },
  {
    n: 3,
    name: 'سارا موسوی',
    sam: 's.mousavi',
    title: 'Customer Support Lead',
    dept: 'business-support',
    photo: photo('#262E3B', 'SM'),
  },
  { n: 4, name: 'رویا کریمی', sam: 'r.karimi', title: 'Product Manager', dept: 'product' },
  { n: 5, name: 'کیان رستمی', sam: 'k.rostami', title: 'SRE', dept: 'infrastructure-devops' },
  {
    n: 6,
    name: 'محمدحسین طاهری‌مقدم',
    sam: 'm.taherimoghaddam',
    title: 'Security Analyst',
    dept: 'security-ai',
  },
  { n: 7, name: 'الهام صادقی', sam: 'e.sadeghi', title: 'HR Business Partner', dept: 'human-resources' },
  { n: 8, name: 'پویا احمدی', sam: 'p.ahmadi', title: null, dept: 'logistics' },
  {
    n: 9,
    name: 'Marjan Beheshti',
    sam: 'm.beheshti',
    title: 'Finance Specialist',
    dept: 'finance',
    photo: photo('#0B5E9E', 'MB'),
  },
  { n: 10, name: 'علی‌رضا نوری', sam: 'a.nouri', title: 'DevOps Engineer', dept: 'infrastructure-devops' },
  { n: 11, name: 'زهرا', sam: 'z.h', title: 'Office Manager', dept: 'office' },
  { n: 12, name: 'بهنام قاسم‌پور', sam: 'b.ghasempour', title: 'Project Manager', dept: 'project-management' },
  { n: 13, name: 'شیرین ملک‌زاده', sam: 'sh.malekzadeh', title: 'UX Designer', dept: 'product' },
  { n: 14, name: 'حسین رجب‌زاده', sam: 'h.rajabzadeh', title: 'QA Engineer', dept: 'development' },
  // 7% of the directory has no department at all — it must not crash a card.
  { n: 15, name: 'Kaveh D.', sam: 'k.d', title: null, dept: null },
  { n: 16, name: 'فاطمه‌سادات حسینی‌زاده', sam: 'f.hosseinizadeh', title: 'Data Analyst', dept: 'security-ai' },
  { n: 17, name: 'میلاد فرهادی', sam: 'm.farhadi', title: 'Engineering Manager', dept: 'management' },
  { n: 18, name: 'نگار اسدی', sam: 'n.asadi', title: 'Recruiter', dept: 'human-resources' },
];

/**
 * The department list as the admin screens need it — every department, not just
 * the ones that happen to have a seeded member. An allowance rule can name a
 * department nobody is in yet, which is exactly when somebody sets one up.
 */
export const departments: DepartmentSummary[] = DEPARTMENTS.map((d) => ({
  id: id(d.sortOrder, 'dept'),
  slug: d.slug,
  name: d.name,
}));

export const departmentsById = new Map(departments.map((d) => [d.id, d]));

export const users: UserSummary[] = SEEDS.map((s) => ({
  id: id(s.n, 'user'),
  samAccountName: s.sam,
  displayName: s.name,
  avatarUrl: s.photo ?? null,
  hasDirectoryPhoto: Boolean(s.photo),
  title: s.title,
  department: s.dept ? dept(s.dept) : null,
}));

export const usersById = new Map(users.map((u) => [u.id, u]));

const u = (n: number): UserSummary => {
  const found = users[n - 1];
  if (!found) throw new Error(`no fixture user ${n}`);
  return found;
};

/**
 * Any fixture person, as a full `UserDetail`.
 *
 * This replaced a single hardcoded `currentUser`, because a mock with one
 * identity cannot exercise any feature that involves two people — and Servatjoo
 * mode, per-colleague spending caps and "mentions of me" are all two-person
 * features that were being tested against a single seat.
 */
export function userDetail(seed: number): UserDetail {
  const summary = u(seed);
  return {
    ...summary,
    // Derived rather than listed: a hardcoded address per person is one more
    // thing to keep in step with the roster.
    email: `${summary.samAccountName}@tejaratshayan.example`,
    roles: ['EMPLOYEE'],
    // Everybody reports to the engineering manager except the manager.
    managerId: seed === 17 ? null : id(17, 'user'),
    joinedAt: '2023-04-16T06:30:00.000Z',
    birthday: null,
    locale: 'fa',
    timezone: 'Asia/Tehran',
    hideFromLeaderboard: false,
    isActive: true,
  };
}

/** The default seat, used by fixtures built at module load. */
export const CURRENT_USER_ID = id(1, 'user');

export const currentUser: UserDetail = userDetail(1);

/* ── Tags ────────────────────────────────────────────────────────────────── */

export const tags: TagDto[] = [
  {
    id: id(1, 'tags'),
    slug: 'ownership',
    label: { en: 'Ownership', fa: 'مسئولیت‌پذیری' },
    description: { en: 'Saw it through', fa: 'کار را تا آخر برد' },
    icon: '🎯',
    color: 'marigold',
    multiplierBps: 10000,
    isActive: true,
    sortOrder: 1,
  },
  {
    id: id(2, 'tags'),
    slug: 'customer-obsession',
    label: { en: 'Customer Obsession', fa: 'مشتری‌مداری' },
    description: null,
    icon: '💬',
    color: 'sky',
    multiplierBps: 12500,
    isActive: true,
    sortOrder: 2,
  },
  {
    id: id(3, 'tags'),
    slug: 'craft',
    label: { en: 'Craft', fa: 'کیفیت کار' },
    description: null,
    icon: '🔨',
    color: 'coral',
    multiplierBps: 10000,
    isActive: true,
    sortOrder: 3,
  },
  {
    id: id(4, 'tags'),
    slug: 'mentoring',
    label: { en: 'Mentoring', fa: 'راهنمایی' },
    description: null,
    icon: '🌱',
    color: 'sky',
    multiplierBps: 12500,
    isActive: true,
    sortOrder: 4,
  },
  {
    id: id(5, 'tags'),
    slug: 'teamwork',
    label: { en: 'Teamwork', fa: 'کار تیمی' },
    description: null,
    icon: '🤝',
    color: 'coral',
    multiplierBps: 10000,
    isActive: true,
    sortOrder: 5,
  },
  {
    id: id(6, 'tags'),
    slug: 'above-and-beyond',
    label: { en: 'Above & Beyond', fa: 'فراتر از انتظار' },
    description: null,
    icon: '🚀',
    color: 'marigold',
    multiplierBps: 15000,
    isActive: true,
    sortOrder: 6,
  },
];

export const tagsBySlug = new Map(tags.map((t) => [t.slug, t]));

const tag = (slug: string): TagDto => {
  const t = tagsBySlug.get(slug);
  if (!t) throw new Error(`unknown tag fixture: ${slug}`);
  return t;
};

/* ── Period + wallet ─────────────────────────────────────────────────────── */

const NOW = new Date('2026-08-08T09:20:00.000Z');
const hoursAgo = (h: number): string => new Date(NOW.getTime() - h * 3_600_000).toISOString();

export const period: AllowancePeriodDto = {
  id: id(1, 'perd'),
  month: 8,
  year: 2026,
  defaultAmount: 500,
  timezone: 'Asia/Tehran',
  rollover: false,
  // Derived from the real clock, in the real calendar. The previous pair were
  // literals, so "days left" was whatever the distance happened to be from
  // whenever they were typed — it read 4 on a day the answer was 11.
  opensAt: jalaliMonthStartIso(0),
  closesAt: jalaliMonthStartIso(1),
  status: 'OPEN',
};

/**
 * The start of the Jalali month `offset` months from the current one, as ISO.
 * Midnight Tehran, matching what the server stores.
 */
function jalaliMonthStartIso(offset: number): string {
  const today = toJalali(new Date());
  const raw = today.month - 1 + offset;
  const year = today.year + Math.floor(raw / 12);
  const month = ((raw % 12) + 12) % 12 + 1;
  const day = fromJalali({ year, month, day: 1 });
  return new Date(
    Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()) - 3.5 * 3_600_000,
  ).toISOString();
}

export const wallet: WalletDto = {
  id: id(1, 'wlet'),
  userId: CURRENT_USER_ID,
  periodId: period.id,
  /** 340 of 500 — 13 full coins and a part-coin, exactly as DESIGN.md §3 draws it. */
  givingBalance: 340,
  earnedBalance: 1_180,
  heldBalance: 45,
  lifetimeGiven: 4_260,
  lifetimeEarned: 6_915,
  /*
   * Deliberately NOT equal to `earnedBalance`. The two measure different things
   * — a spendable balance against a season's recognitions — and a fixture that
   * made them match would hide the very case the card now exists to explain.
   */
  earnedThisSeason: 1_050,
  spentThisYear: 180,
  updatedAt: hoursAgo(3),
};

/* ── Feed ────────────────────────────────────────────────────────────────── */

interface RecoSeed {
  n: number;
  from: number;
  to: number;
  amount: number;
  bonus?: number;
  message: string;
  tags: string[];
  hours: number;
  reactions?: [string, number, boolean][];
  comments?: number;
  edited?: boolean;
  visibility?: 'PUBLIC' | 'PRIVATE';
  /** Anti-trading: capped receipt. */
  spendable?: number;
}

const RECOS: RecoSeed[] = [
  {
    n: 1,
    from: 3,
    to: 2,
    amount: 25,
    message:
      'تا وقتی مشکل مشتری واقعاً حل نشد پای تماس ماند — نه تا وقتی تیکت بسته شود. ساعت یازده شب.',
    tags: ['ownership', 'customer-obsession'],
    hours: 2,
    reactions: [
      ['🎉', 12, true],
      ['👏', 4, false],
    ],
    comments: 3,
  },
  {
    n: 2,
    from: 4,
    to: 13,
    amount: 50,
    message:
      'سه بار طرح صفحه‌ی پرداخت را بازنویسی کرد تا جایی که دیگر هیچ‌کس در تست کاربری گیر نکرد. صبرش روی جزئیات چیزی است که ما کم داریم.',
    tags: ['craft'],
    hours: 5,
    reactions: [['👏', 7, false]],
    comments: 1,
  },
  {
    n: 3,
    from: 2,
    to: 1,
    amount: 25,
    message:
      'کل بعدازظهر نشست و معماری کش را برایم توضیح داد، بدون اینکه یک بار بگوید «این که واضح است».',
    tags: ['mentoring'],
    hours: 9,
    reactions: [
      ['🌱' /* not in the canonical set on purpose: server data can drift */, 2, false],
      ['❤️', 5, true],
    ],
    comments: 0,
  },
  {
    n: 4,
    from: 5,
    to: 10,
    amount: 100,
    bonus: 25,
    message:
      'ساعت ۳ بامداد پیجر خورد و تا صبح کنار سیستم ماند؛ صبح هم گزارش پس‌ازحادثه را نوشت که هیچ‌کس مجبور نباشد حدس بزند چه شد.',
    tags: ['above-and-beyond', 'ownership'],
    hours: 26,
    reactions: [
      ['🎉', 21, false],
      ['🔥', 9, false],
    ],
    comments: 6,
  },
  {
    n: 5,
    from: 7,
    to: 11,
    amount: 10,
    message: 'دفتر را برای جلسه‌ی هیئت‌مدیره در چهل دقیقه آماده کرد. هیچ‌کس نفهمید چقدر عجله بود.',
    tags: ['teamwork'],
    hours: 30,
    reactions: [['👏', 3, false]],
    comments: 0,
  },
  {
    n: 6,
    from: 6,
    to: 16,
    amount: 25,
    message:
      'The audit script she wrote found two stale service accounts nobody had noticed since 2023. Quietly, on a Thursday.',
    tags: ['craft', 'ownership'],
    hours: 48,
    reactions: [['🔥', 6, true]],
    comments: 2,
  },
  {
    n: 7,
    from: 12,
    to: 8,
    amount: 25,
    message:
      'تحویل انبار را دو روز جلو انداخت تا تیم فروش سر قولش بماند. بدون اینکه از کسی اجازه بخواهد یا به کسی بگوید.',
    tags: ['ownership'],
    hours: 54,
    reactions: [],
    comments: 0,
    edited: true,
  },
  {
    n: 8,
    from: 17,
    to: 14,
    amount: 50,
    message:
      'مجموعه تست‌های رگرسیون را از چهل دقیقه به شش دقیقه رساند. هر روز، برای هر مهندس، شش دقیقه.',
    tags: ['craft', 'teamwork'],
    hours: 72,
    reactions: [
      ['🎉', 8, false],
      ['👏', 11, false],
    ],
    comments: 4,
  },
  {
    n: 9,
    from: 18,
    to: 7,
    amount: 25,
    message: 'سه روز پشت سر هم مصاحبه گرفت و هنوز هم به هر کاندیدا بازخورد نوشت.',
    tags: ['above-and-beyond'],
    hours: 96,
    reactions: [['❤️', 4, false]],
    comments: 1,
  },
  {
    n: 10,
    from: 2,
    to: 1,
    amount: 50,
    /** Anti-trading in the wild: cap already reached from this colleague. */
    spendable: 20,
    message:
      'دوباره: بدون او هیچ‌کدام از این ریلیزها سر وقت نمی‌رفت بیرون. این ماه سومین بار است که می‌نویسم.',
    tags: ['teamwork'],
    hours: 120,
    reactions: [['👏', 2, false]],
    comments: 0,
  },
  {
    n: 11,
    from: 9,
    to: 12,
    amount: 25,
    message: 'گزارش بستن ماه را یک روز زودتر آماده کرد تا تیم مالی مجبور نشود آخر هفته کار کند.',
    tags: ['teamwork'],
    hours: 140,
    reactions: [],
    comments: 0,
    visibility: 'PRIVATE',
  },
  {
    n: 12,
    from: 13,
    to: 4,
    amount: 25,
    message:
      'وقتی گفتم این فیچر را نمی‌رسیم، به‌جای فشار آوردن نشست و با هم دامنه‌اش را کوچک کردیم. همان چیزی که ساختیم درست‌تر بود.',
    tags: ['mentoring', 'craft'],
    hours: 168,
    reactions: [['🎉', 5, false]],
    comments: 2,
  },
];

export const recognitions: RecognitionDto[] = RECOS.map((r) => {
  const amount = r.amount;
  const bonus = r.bonus ?? 0;
  const face = amount + bonus;
  const spendable = r.spendable ?? face;
  return {
    id: id(r.n, 'reco'),
    batchId: null,
    sender: u(r.from),
    receiver: u(r.to),
    amount,
    bonusAmount: bonus,
    multiplierBps: bonus > 0 ? Math.round(((amount + bonus) / amount) * 10000) : 10000,
    message: r.message,
    visibility: r.visibility ?? 'PUBLIC',
    origin: 'web',
    editedAt: r.edited ? hoursAgo(r.hours - 0.1) : null,
    editCount: r.edited ? 1 : 0,
    spendableAmount: spendable,
    forfeitedAmount: face - spendable,
    reactionCount: (r.reactions ?? []).reduce((sum, [, c]) => sum + c, 0),
    commentCount: r.comments ?? 0,
    createdAt: hoursAgo(r.hours),
    tags: r.tags.map(tag),
    reactions: (r.reactions ?? []).map(([emoji, count, mine]) => ({ emoji, count, mine })),
  };
});

/* ── Notifications ───────────────────────────────────────────────────────── */

/**
 * DELIBERATELY NOT IN ORDER. The client sorts these — unread first, each group
 * newest first — and a fixture already in the right order would let a broken
 * sort look fine. Please leave 20h below 7h.
 */
export const notifications: NotificationDto[] = [
  {
    id: id(1, 'notf'),
    type: 'RECOGNITION_RECEIVED',
    payload: { recognitionId: id(3, 'reco'), senderId: id(2, 'user'), amount: 25 },
    groupKey: null,
    readAt: null,
    createdAt: hoursAgo(9),
  },
  {
    id: id(2, 'notf'),
    type: 'RECOGNITION_REACTED',
    payload: { recognitionId: id(3, 'reco'), count: 5 },
    groupKey: `react:${id(3, 'reco')}`,
    readAt: null,
    createdAt: hoursAgo(7),
  },
  {
    id: id(3, 'notf'),
    type: 'ALLOWANCE_EXPIRING',
    payload: { remaining: 340, closesAt: period.closesAt },
    groupKey: null,
    readAt: null,
    createdAt: hoursAgo(20),
  },
  {
    id: id(4, 'notf'),
    type: 'BADGE_AWARDED',
    payload: { badgeSlug: 'mentor-bronze' },
    groupKey: null,
    readAt: hoursAgo(50),
    createdAt: hoursAgo(52),
  },
  /*
   * A celebration grant, which is the one coin movement nobody asked for: no
   * colleague sent it, it appears in no feed, and the only trace of it is a
   * balance that moved. The payload carries the amount so the sentence can say
   * how much, rather than leaving somebody to subtract yesterday's number.
   */
  {
    id: id(5, 'notf'),
    type: 'BIRTHDAY',
    payload: { amount: 100, reason: 'Birthday gift from the company' },
    groupKey: null,
    readAt: null,
    createdAt: hoursAgo(30),
  },
  {
    id: id(6, 'notf'),
    type: 'ANNIVERSARY',
    payload: { amount: 175, yearsOfService: 3, reason: 'Work anniversary' },
    groupKey: null,
    readAt: hoursAgo(48),
    createdAt: hoursAgo(60),
  },
];

/* ── Rewards ─────────────────────────────────────────────────────────────── */

export const rewards: RewardDto[] = [
  {
    id: id(1, 'rwrd'),
    slug: 'espresso',
    title: { en: 'Espresso', fa: 'اسپرسو' },
    description: { en: 'From the office café.', fa: 'از کافه‌ی دفتر.' },
    imageUrl: null,
    cost: 45,
    category: 'CAFE',
    stock: null,
    isActive: true,
    requiresApproval: false,
    fulfillmentType: 'INSTANT_VOUCHER',
    dailyLimitPerUser: 2,
    voucherTtlMinutes: 15,
    etaDays: null,
    sortOrder: 1,
    vendorId: null,
  },
  {
    id: id(2, 'rwrd'),
    slug: 'lunch-voucher',
    title: { en: 'Lunch voucher', fa: 'بن ناهار' },
    description: { en: 'One lunch at the canteen.', fa: 'یک وعده ناهار در سلف.' },
    imageUrl: null,
    cost: 120,
    category: 'CAFE',
    stock: 40,
    isActive: true,
    requiresApproval: false,
    fulfillmentType: 'INSTANT_VOUCHER',
    dailyLimitPerUser: 1,
    voucherTtlMinutes: 15,
    etaDays: null,
    sortOrder: 2,
    vendorId: null,
  },
  {
    id: id(3, 'rwrd'),
    slug: 'company-hoodie',
    title: { en: 'Company hoodie', fa: 'هودی شرکت' },
    description: { en: 'Sizes S–XXL.', fa: 'سایزهای S تا XXL.' },
    imageUrl: null,
    cost: 900,
    category: 'PHYSICAL',
    stock: 6,
    isActive: true,
    requiresApproval: true,
    fulfillmentType: 'MANUAL',
    dailyLimitPerUser: null,
    voucherTtlMinutes: null,
    etaDays: 10,
    sortOrder: 3,
    vendorId: null,
  },
  {
    id: id(4, 'rwrd'),
    slug: 'extra-day-off',
    title: { en: 'An extra day off', fa: 'یک روز مرخصی اضافه' },
    description: { en: 'Approved by your manager.', fa: 'با تأیید مدیرتان.' },
    imageUrl: null,
    cost: 2_400,
    category: 'EXPERIENCE',
    stock: null,
    isActive: true,
    requiresApproval: true,
    fulfillmentType: 'MANUAL',
    dailyLimitPerUser: null,
    voucherTtlMinutes: null,
    etaDays: 3,
    sortOrder: 4,
    vendorId: null,
  },
];

/* ── Vendors (feature 1) ──────────────────────────────────────────────────── */

/**
 * The café is a row here, not a branch anywhere. A reward's behaviour comes from
 * `category` + `fulfillmentType`; the vendor is who supplies it.
 */
export const vendors: VendorDto[] = [
  {
    id: id(1, 'vndr'),
    slug: 'company-cafe',
    name: { en: 'Company Café', fa: 'کافهٔ شرکت' },
    description: {
      en: 'The counter on the ground floor.',
      fa: 'پیشخوان طبقهٔ همکف.',
    },
    logoUrl: null,
    rewardCount: 0,
  },
  {
    id: id(2, 'vndr'),
    slug: 'workplace-supplies',
    name: { en: 'Workplace Supplies', fa: 'تدارکات اداری' },
    description: { en: 'Physical items, ordered in batches.', fa: 'اقلام فیزیکی، سفارش دسته‌ای.' },
    logoUrl: null,
    rewardCount: 0,
  },
  {
    id: id(3, 'vndr'),
    slug: 'people-team',
    name: { en: 'People Team', fa: 'تیم منابع انسانی' },
    description: { en: 'Time off and anything needing a manager.', fa: 'مرخصی و مواردی که تأیید مدیر می‌خواهد.' },
    logoUrl: null,
    rewardCount: 0,
  },
];

/** Attribution by category, mirroring what the seed does server-side. */
const VENDOR_BY_CATEGORY: Partial<Record<RewardCategory, string>> = {
  CAFE: id(1, 'vndr'),
  PHYSICAL: id(2, 'vndr'),
  EXPERIENCE: id(3, 'vndr'),
};

for (const reward of rewards) {
  reward.vendorId = VENDOR_BY_CATEGORY[reward.category] ?? null;
}
for (const vendor of vendors) {
  vendor.rewardCount = rewards.filter((r) => r.vendorId === vendor.id && r.isActive).length;
}

/* ── Leaderboard / badges ────────────────────────────────────────────────── */

export const leaderboard: LeaderboardRow[] = [
  { rank: 1, user: u(2), earned: 1_640, given: 420, tagMix: { ownership: 0.4, craft: 0.35, mentoring: 0.25 }, delta: 1 },
  { rank: 2, user: u(3), earned: 1_480, given: 500, tagMix: { 'customer-obsession': 0.6, teamwork: 0.4 }, delta: -1 },
  { rank: 3, user: u(10), earned: 1_390, given: 275, tagMix: { 'above-and-beyond': 0.5, ownership: 0.5 }, delta: 2 },
  { rank: 4, user: u(4), earned: 1_240, given: 380, tagMix: { craft: 0.45, mentoring: 0.3, teamwork: 0.25 }, delta: 3 },
  { rank: 5, user: u(5), earned: 1_180, given: 190, tagMix: { ownership: 0.7, craft: 0.3 }, delta: -1 },
  { rank: 6, user: u(13), earned: 1_120, given: 300, tagMix: { craft: 0.8, teamwork: 0.2 }, delta: 0 },
  { rank: 7, user: u(14), earned: 980, given: 155, tagMix: { craft: 0.6, teamwork: 0.4 }, delta: 4 },
  { rank: 8, user: u(16), earned: 940, given: 120, tagMix: { ownership: 0.55, craft: 0.45 }, delta: -2 },
  { rank: 12, user: u(1), earned: 860, given: 160, tagMix: { mentoring: 0.5, craft: 0.3, teamwork: 0.2 }, delta: 2 },
];

export const badges: UserBadgeDto[] = [
  {
    id: id(1, 'bdge'),
    slug: 'mentor-bronze',
    title: { en: 'Mentor', fa: 'راهنما' },
    icon: '🌱',
    tier: 'BRONZE',
    awardedAt: hoursAgo(52),
    progress: { current: 10, target: 10 },
  },
  {
    id: id(2, 'bdge'),
    slug: 'generous-silver',
    title: { en: 'Generous', fa: 'بخشنده' },
    icon: '🎁',
    tier: 'SILVER',
    awardedAt: hoursAgo(700),
    progress: { current: 24, target: 30 },
  },
];

/* ── The /me bundle ──────────────────────────────────────────────────────── */

export const meBundle: MeBundle = {
  user: currentUser,
  wallet,
  period,
  unreadNotifications: notifications.filter((n) => n.readAt === null).length,
  settings: {
    minAmount: 5,
    maxAmount: 100,
    messageMinLength: 10,
    messageMaxLength: 500,
    minTags: 1,
    maxTags: 3,
    coinDenomination: 25,
    pairSpendableCapPerSeason: 150,
  },
};

/* ── Surveys ─────────────────────────────────────────────────────────────── */

/**
 * One open pulse question.
 *
 * `responseCount` sits three short of the reveal floor on purpose: the screen's
 * interesting state is the withheld one, and a fixture that starts above the
 * threshold would mean nobody ever sees the sentence explaining why results are
 * hidden — which is the part of this feature people need to trust.
 */
export const surveys: SurveyDto[] = [
  {
    id: id(1, 'srvy'),
    slug: 'recognition-specificity',
    title: {
      en: 'Pulse: is recognition landing?',
      fa: 'نظرسنجی: قدردانی به هدف می‌خورد؟',
    },
    description: null,
    closesAt: new Date(Date.now() + 6 * 86_400_000).toISOString(),
    hasResponded: false,
    minResponsesToReveal: 12,
    responseCount: 9,
    questions: [
      {
        id: id(1, 'qstn'),
        kind: 'SCALE',
        prompt: {
          en: 'Over the past two weeks, how often did recognition you received feel specific rather than generic?',
          fa: 'در دو هفتهٔ گذشته، قدردانی‌هایی که دریافت کردی چقدر مشخص و دقیق بودند، نه کلی و تکراری؟',
        },
        options: { min: 1, max: 5 },
        required: true,
        sortOrder: 0,
      },
    ],
  },
  /**
   * A nomination survey, whose choices are the company rather than a fixed list.
   *
   * It is here so the employee screen's colleague picker and the admin's
   * ranked-results view are exercised by `pnpm dev` without anybody having to
   * open a survey, answer it from several accounts and score it first.
   */
  {
    id: id(2, 'srvy'),
    slug: 'employee-of-the-year',
    title: {
      en: 'Employee of the year',
      fa: 'کارمند سال',
    },
    description: {
      en: 'Name one colleague whose work made the year better. You cannot name yourself.',
      fa: 'یک همکار را نام ببر که کارش سال را بهتر کرد. نمی‌توانی خودت را نام ببری.',
    },
    closesAt: new Date(Date.now() + 20 * 86_400_000).toISOString(),
    hasResponded: false,
    minResponsesToReveal: 12,
    responseCount: 14,
    questions: [
      {
        id: id(2, 'qstn'),
        kind: 'PEER_NOMINATION',
        prompt: {
          en: 'Who was the employee of the year?',
          fa: 'کارمند سال چه کسی بود؟',
        },
        // No options: the choices ARE the directory, resolved when somebody answers.
        options: null,
        required: true,
        sortOrder: 0,
      },
    ],
  },
];
