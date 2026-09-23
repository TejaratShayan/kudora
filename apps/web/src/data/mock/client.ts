import {
  applyPairCap,
  ANTI_TRADING_DEFAULTS,
  AUDIT_ACTION_LIST,
  checkPayoutRequest,
  coinsToToman,
  isValidSheba,
  maskSheba,
  normaliseSheba,
  type I18nText,
} from '@kudora/shared';
import type { LeaderboardRange } from '@kudora/shared';

import type { KudoraApi } from '../client';
import type {
  AdjustStockInput,
  AdminRewardDto,
  AdminTagDto,
  BulkDecisionResult,
  AdminVendorDto,
  AllowanceBundle,
  AuditActionGroup,
  AuditFilters,
  AuditPage,
  AuditRow,
  AllowanceOverrideDto,
  AllowancePreview,
  AllowanceRuleDto,
  AdminSurveyDto,
  AuthSession,
  CreateAllowanceRuleInput,
  CreateRewardInput,
  CreateSurveyInput,
  CreateTagInput,
  CreateVendorInput,
  EmojiBurstDto,
  ModerationConfig,
  Celebrant,
  CelebrationsBundle,
  CreateRecognitionInput,
  FeedQuery,
  LoginInput,
  SettingDto,
  SettingsBundle,
  UpdateAllowanceRuleInput,
  UpdateRewardInput,
  UpdateTagInput,
  UpdateVendorInput,
  LeaderboardRow,
  MeBundle,
  MyRedemptionDto,
  NotificationDto,
  Page,
  ProfileBundle,
  QueuedRedemptionDto,
  RecognitionDto,
  RedemptionStatus,
  RequestRedemptionResult,
  RewardDto,
  Role,
  PersonnelRow,
  PersonnelQuery,
  DepartmentRef,
  RoleMappingDto,
  RoleOverrideDto,
  SurveyStatus,
  TagDto,
  UserSummary,
  VoucherLookup,
  CounterSale,
  CounterWallet,
  PayoutDto,
  PayoutStatus,
  VendorBankInput,
  SuspendedUserDto,
  VendorLedgerRow,
  PersonDates,
  CommentDto,
  UpdateDatesInput,
  VendorLedgerType,
} from '../types';
import * as fx from './fixtures';
import { getMockSession, resolveDemoAccount, setMockSession } from './session';

/**
 * In-memory implementation of `KudoraApi`.
 *
 * It is a real little server, not a stub: it holds mutable state, it applies
 * the actual shared business rules (`applyPairCap`) so the anti-trading path is
 * exercised in development, it paginates, and it is slow on purpose so that
 * skeletons, optimistic updates and error states are visible during
 * development instead of being discovered in production.
 */

const LATENCY_MS = 260;
const PAGE_SIZE = 6;

/** Set VITE_MOCK_FAIL_RATE=0.2 to develop against a flaky network. */
const FAIL_RATE = Number(import.meta.env.VITE_MOCK_FAIL_RATE ?? 0);

function delay<T>(value: T, ms = LATENCY_MS): Promise<T> {
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      if (FAIL_RATE > 0 && Math.random() < FAIL_RATE) {
        reject(new Error('mock: simulated network failure'));
        return;
      }
      resolve(value);
    }, ms);
  });
}

/* Mutable session state — reset on reload, which is the right lifetime. */

/**
 * Uploaded avatars, keyed by the person they belong to.
 *
 * This replaced a single module-level object URL, which had two bugs that
 * together produced "I uploaded a photo and nobody else can see it":
 *
 *   1. It was applied to EVERY profile, so opening a colleague's page showed
 *      your picture on their name.
 *   2. `URL.createObjectURL` is scoped to the tab that made it. The feed, the
 *      leaderboard, the header and every other tab held a URL that resolved to
 *      nothing — so the photo appeared on exactly one screen.
 *
 * A data URL in `localStorage`, keyed by user id, fixes both: it is per-person,
 * it survives a reload, and it is readable from another tab — which is as close
 * as a mock gets to "another person can see it". The real API stores bytes in
 * Postgres and serves them from /users/:id/avatar; this models the OUTCOME.
 */
const AVATAR_KEY = 'kudora.mock.avatars';

function readAvatars(): Record<string, string> {
  try {
    const raw = localStorage.getItem(AVATAR_KEY);
    const parsed: unknown = raw === null ? {} : JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function writeAvatars(next: Record<string, string>): void {
  try {
    localStorage.setItem(AVATAR_KEY, JSON.stringify(next));
  } catch {
    /* private mode, or a picture larger than the storage quota */
  }
}

/**
 * Date corrections, keyed by person.
 *
 * Modelled with the same two-column split the database uses — a directory value
 * and an override that sync never touches — because collapsing them here would
 * hide the one behaviour worth demonstrating: withdrawing a correction restores
 * what the directory said rather than blanking the field.
 */
/** Threads by recognition. Session-lived, like the rest of the mock's writes. */
const mockComments = new Map<string, CommentDto[]>();

const dateOverrides = new Map<string, { birthday?: string | null; joinedAt?: string | null; showBirthday?: boolean }>();

function datesFor(userId: string): PersonDates {
  const user = fx.usersById.get(userId);
  const detail = fx.userDetail(1);
  const override = dateOverrides.get(userId) ?? {};
  return {
    id: userId,
    displayName: user?.displayName ?? detail.displayName,
    birthday: '1990-01-01',
    birthdayOverride: override.birthday ?? null,
    birthdaySource: override.birthday == null ? 'DIRECTORY' : 'ADMIN',
    joinedAt: '2023-04-16',
    joinedAtOverride: override.joinedAt ?? null,
    joinedAtSource: override.joinedAt == null ? 'DIRECTORY' : 'ADMIN',
    showBirthday: override.showBirthday ?? true,
  };
}

function applyDates(userId: string, input: UpdateDatesInput): PersonDates {
  const current = dateOverrides.get(userId) ?? {};
  dateOverrides.set(userId, {
    ...current,
    ...(input.birthday === undefined ? {} : { birthday: input.birthday }),
    ...(input.joinedAt === undefined ? {} : { joinedAt: input.joinedAt }),
    ...(input.showBirthday === undefined ? {} : { showBirthday: input.showBirthday }),
  });
  return datesFor(userId);
}

/** The avatar to show for a person: their upload if there is one, else theirs. */
export function avatarFor(userId: string, fallback: string | null): string | null {
  return readAvatars()[userId] ?? fallback;
}

/**
 * Applies uploaded avatars to anything user-shaped on its way out.
 *
 * Applied at every read rather than written into the fixtures, because the
 * fixtures are built once at module load and an upload happens later — and
 * possibly in another tab, which is the case that was broken.
 */
function withAvatar<T extends { id: string; avatarUrl: string | null }>(user: T): T {
  const resolved = avatarFor(user.id, user.avatarUrl);
  return resolved === user.avatarUrl ? user : { ...user, avatarUrl: resolved };
}

/**
 * PNG and JPEG signatures. The same two the server accepts, recognised the same
 * way: from the bytes, never from `file.type`, which the browser infers from the
 * extension and a renamed `.exe` therefore claims freely.
 */
function sniffImageType(head: Uint8Array): 'png' | 'jpeg' | null {
  const starts = (...bytes: number[]): boolean => bytes.every((b, i) => head[i] === b);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'png';
  if (starts(0xff, 0xd8, 0xff)) return 'jpeg';
  return null;
}
let feed: RecognitionDto[] = [...fx.recognitions];
let wallet = { ...fx.wallet };
let notifications: NotificationDto[] = [...fx.notifications];
let nextId = 1000;

/**
 * Spendable credited to the current user from each colleague this season.
 * Seeded from the fixtures so the capped card in the feed is consistent with
 * what a new send would do.
 */
const pairSpendable = new Map<string, number>();
for (const r of fx.recognitions) {
  if (r.receiver.id !== meId()) continue;
  pairSpendable.set(r.sender.id, (pairSpendable.get(r.sender.id) ?? 0) + r.spendableAmount);
}

/* ── admin fixtures (feature 3) ───────────────────────────────────────────── */

/**
 * A representative slice of the API's settings registry — enough of each `kind`
 * that every control the admin screen can render has something to render.
 *
 * Deliberately NOT the full list. Mirroring all nineteen keys here would create a
 * second declaration of the registry that drifts from the real one, and the mock's
 * job is to exercise the screen, not to be the source of truth for company policy.
 */
const MOCK_SETTINGS: readonly Omit<SettingDto, 'value' | 'isDefault' | 'updatedBy' | 'updatedAt'>[] = [
  {
    key: 'allowance.monthlyAmount',
    group: 'allowance',
    kind: 'int',
    unit: 'kudos',
    affectsMoney: true,
    label: { en: 'Monthly giving allowance', fa: 'سقف ماهانهٔ اهدا' },
    help: {
      en: 'The company default. Department, role and per-person tiers override it. Takes effect for the next monthly grant, not retroactively.',
      fa: 'مقدار پیش‌فرض شرکت. تنظیمات دپارتمان، نقش و کاربر بر آن اولویت دارند. از گرنت ماه بعد اعمال می‌شود، نه گذشته‌نگر.',
    },
    defaultValue: 500,
  },
  {
    key: 'allowance.rollover',
    group: 'allowance',
    kind: 'boolean',
    unit: null,
    affectsMoney: true,
    label: { en: 'Unspent allowance rolls over', fa: 'انتقال سقف مصرف‌نشده' },
    help: {
      en: 'Off means an unspent giving allowance expires at the end of the month, which is what keeps recognition timely.',
      fa: 'خاموش یعنی سقف اهدای مصرف‌نشده در پایان ماه منقضی می‌شود؛ همین باعث می‌شود قدردانی به‌موقع انجام شود.',
    },
    defaultValue: false,
  },
  {
    key: 'recognition.minAmount',
    group: 'recognition',
    kind: 'int',
    unit: 'kudos',
    affectsMoney: true,
    label: { en: 'Smallest send', fa: 'کمترین مقدار ارسال' },
    help: {
      en: 'Must not exceed the largest send.',
      fa: 'نباید از بیشترین مقدار ارسال بزرگ‌تر باشد.',
    },
    defaultValue: 5,
  },
  {
    key: 'recognition.maxAmount',
    group: 'recognition',
    kind: 'int',
    unit: 'kudos',
    affectsMoney: true,
    label: { en: 'Largest send', fa: 'بیشترین مقدار ارسال' },
    help: {
      en: 'Per recipient, per recognition. A multi-recipient send is charged this much for each person.',
      fa: 'به ازای هر گیرنده در هر قدردانی. ارسال چندنفره برای هر نفر جداگانه محاسبه می‌شود.',
    },
    defaultValue: 100,
  },
  {
    key: 'antiTrading.enabled',
    group: 'antiTrading',
    kind: 'boolean',
    unit: null,
    affectsMoney: true,
    label: { en: 'Enforce the per-pair cap', fa: 'اعمال سقف هر جفت' },
    help: {
      en: 'Off means every Kudo received is spendable, however it was obtained. Turn this off only to investigate.',
      fa: 'خاموش یعنی هر کودوی دریافتی قابل خرج است، فارغ از نحوهٔ دریافت. فقط برای بررسی خاموش کنید.',
    },
    defaultValue: true,
  },
  {
    key: 'antiTrading.pairSpendableCapPerSeason',
    group: 'antiTrading',
    kind: 'int',
    unit: 'kudos',
    affectsMoney: true,
    label: { en: 'Spendable per colleague per season', fa: 'سقف قابل‌خرج از هر همکار در فصل' },
    help: {
      en: 'Beyond this, Kudos from the same colleague still arrive but are clawed back as non-spendable. 0 disables the cap.',
      fa: 'فراتر از این مقدار، کودوهای همان همکار می‌رسند اما به‌صورت غیرقابل‌خرج بازپس گرفته می‌شوند. مقدار ۰ سقف را غیرفعال می‌کند.',
    },
    defaultValue: ANTI_TRADING_DEFAULTS.pairSpendableCapPerSeason,
  },
  {
    key: 'payout.enabled',
    group: 'payout',
    kind: 'boolean',
    unit: null,
    affectsMoney: true,
    label: { en: 'Supplier payouts', fa: 'تسویهٔ تأمین‌کننده' },
    help: {
      en: 'Lets a supplier convert the Kudos its counter has earned into money.',
      fa: 'به تأمین‌کننده اجازه می‌دهد کودوهای به‌دست‌آمده در باجه را به پول تبدیل کند.',
    },
    defaultValue: true,
  },
  {
    key: 'payout.tomanPerKudo',
    group: 'payout',
    kind: 'int',
    unit: null,
    affectsMoney: true,
    label: { en: 'Toman per Kudo', fa: 'تومان به ازای هر کودو' },
    help: {
      en: 'What one Kudo is worth at settlement. Requests already in the queue keep the rate they were made at.',
      fa: 'ارزش هر کودو هنگام تسویه. درخواست‌های داخل صف نرخ زمان ثبت خود را نگه می‌دارند.',
    },
    defaultValue: 1_000,
  },
  {
    key: 'payout.minimumCoins',
    group: 'payout',
    kind: 'int',
    unit: 'kudos',
    affectsMoney: true,
    label: { en: 'Minimum payout', fa: 'حداقل مبلغ تسویه' },
    help: {
      en: 'The smallest request a supplier may submit.',
      fa: 'کوچک‌ترین درخواستی که تأمین‌کننده می‌تواند ثبت کند.',
    },
    defaultValue: 100,
  },
];

/** Only keys an admin has actually saved are "not default" — same as the API. */
const savedKeys = new Set<string>();
const settingValues = new Map<string, unknown>(MOCK_SETTINGS.map((d) => [d.key, d.defaultValue]));

/** Set by the reset button, read back by the bundle. Mirrors the Setting row. */
let limitsResetAt: string | null = null;

function settingsBundle(): SettingsBundle {
  return {
    limitsResetAt,
    groups: ['allowance', 'recognition', 'antiTrading', 'payout'],
    settings: MOCK_SETTINGS.map((d) => ({
      ...d,
      value: settingValues.get(d.key),
      isDefault: !savedKeys.has(d.key),
      updatedBy: savedKeys.has(d.key) ? meId() : null,
      updatedAt: savedKeys.has(d.key) ? new Date().toISOString() : null,
    })),
  };
}

const allowance: AllowanceBundle = {
  companyDefault: 500,
  rules: [],
  overrides: [],
};

/**
 * The admin view of the same suppliers, with the fields the storefront must not
 * carry: contact details, retired ones, and the total reward count rather than the
 * active one.
 */
/**
 * The seeded café operator — seat 11, the `cafe` demo account.
 *
 * Built from the roster rather than hardcoded, so signing in as that account and
 * opening the counter wallet finds the assignment the admin screen shows.
 */
const MOCK_OPERATOR = (() => {
  const operator = fx.userDetail(11);
  return {
    id: operator.id,
    displayName: operator.displayName,
    samAccountName: operator.samAccountName,
  };
})();

const adminVendors: AdminVendorDto[] = fx.vendors.map((v, i) => ({
  ...v,
  contactEmail: i === 0 ? null : `${v.slug}@example.invalid`,
  contactPhone: null,
  isActive: true,
  sortOrder: i,
  defaultFulfillmentType: v.slug === 'company-cafe' ? ('INSTANT_VOUCHER' as const) : null,
  defaultRequiresApproval: v.slug === 'company-cafe' ? false : null,
  defaultVoucherTtlMinutes: v.slug === 'company-cafe' ? 15 : null,
  _count: { rewards: fx.rewards.filter((r) => r.vendorId === v.id).length },
  // The café starts with a balance and a bank account so the payout flow is
  // reachable in the mock without first burning twenty vouchers by hand.
  coinBalance: v.slug === 'company-cafe' ? 4_820 : 0,
  heldBalance: 0,
  bankAccountHolder: v.slug === 'company-cafe' ? 'کافهٔ شرکت' : null,
  bankIban: v.slug === 'company-cafe' ? 'IR820540102680020817909002' : null,
  bankName: v.slug === 'company-cafe' ? 'بانک ملت' : null,
  operators: v.slug === 'company-cafe' ? [{ id: 'vendor-operator-1', user: MOCK_OPERATOR }] : [],
}));

/**
 * Redemptions the mock has issued this session.
 *
 * Held coins are modelled properly rather than faked: a request debits `wallet`
 * exactly as the API does, so the rewards page really does show a smaller balance
 * afterwards and the "you cannot afford this" path is reachable in development.
 */
const myRedemptions: MyRedemptionDto[] = [];
let queue: QueuedRedemptionDto[] = [];

const adminRewards: AdminRewardDto[] = fx.rewards.map((r) => ({
  ...r,
  lowStockAt: r.stock === null ? null : 5,
  visibleToDepartmentIds: [],
  vendor:
    fx.vendors.find((v) => v.id === r.vendorId) === undefined
      ? null
      : {
          id: r.vendorId!,
          slug: fx.vendors.find((v) => v.id === r.vendorId)!.slug,
          name: fx.vendors.find((v) => v.id === r.vendorId)!.name,
          isActive: true,
        },
  _count: { redemptions: 0 },
}));

const adminTags: AdminTagDto[] = fx.tags.map((t, i) => ({
  ...t,
  suggestedAmount: [25, 25, 50, 25, 50, 25][i] ?? 25,
  _count: { recognitions: fx.recognitions.filter((r) => r.tags.some((x) => x.id === t.id)).length },
}));

function visibleToMe(r: RecognitionDto): boolean {
  return (
    r.visibility === 'PUBLIC' ||
    r.sender.id === meId() ||
    r.receiver.id === meId()
  );
}

function matchesScope(r: RecognitionDto, query: FeedQuery): boolean {
  const viewer = me();
  switch (query.scope) {
    case 'company':
      return true;
    case 'mentions':
      return r.sender.id === viewer.id || r.receiver.id === viewer.id;
    case 'team':
    case 'department': {
      const slug = viewer.department?.slug;
      if (!slug) return false;
      return r.sender.department?.slug === slug || r.receiver.department?.slug === slug;
    }
  }
}

/**
 * WHO IS SIGNED IN, resolved on every call rather than captured once.
 *
 * The mock used to answer this with a module constant, which made every
 * two-person feature untestable: you were always the same person, so a
 * per-colleague cap had one side, "mentions of me" was everything, and throwing
 * an emoji meant throwing it at yourself. A demo account now names a seat in
 * the fixture roster and this reads it.
 */
function me(): ReturnType<typeof fx.userDetail> {
  const session = getMockSession();
  if (session === null) return withAvatar(fx.currentUser);
  return withAvatar({ ...fx.userDetail(session.seed), roles: session.roles });
}

function meId(): string {
  return me().id;
}

function signedInUser(): ReturnType<typeof fx.userDetail> {
  return me();
}

/**
 * Moderation, and the emoji queue behind Servatjoo mode.
 *
 * The word list starts EMPTY rather than pre-filled with a guess. A blocklist
 * somebody in another country wrote is not a policy, and shipping one invites
 * "why is this word blocked?" before anybody has decided it should be.
 */
const MODERATION_KEY = 'kudora.mock.moderation';

const MODERATION_DEFAULTS: ModerationConfig = {
  forbiddenWords: [],
  playfulPersian: false,
  servatjooEnabled: false,
  forbiddenEmojis: [],
};

/**
 * Persisted in `localStorage`, for the same reason as the emoji queue: this is
 * COMPANY configuration, and a company setting that resets per browser tab is a
 * setting an admin turns on and a colleague cannot see. Local storage is the
 * closest a mock gets to "one server everybody talks to".
 */
function readModeration(): ModerationConfig {
  try {
    const raw = localStorage.getItem(MODERATION_KEY);
    if (raw === null) return { ...MODERATION_DEFAULTS };
    const parsed: unknown = JSON.parse(raw);
    // Spread over the defaults so a stored blob written before a field existed
    // does not leave that field undefined.
    return typeof parsed === 'object' && parsed !== null
      ? { ...MODERATION_DEFAULTS, ...(parsed as Partial<ModerationConfig>) }
      : { ...MODERATION_DEFAULTS };
  } catch {
    return { ...MODERATION_DEFAULTS };
  }
}

function writeModeration(next: ModerationConfig): void {
  try {
    localStorage.setItem(MODERATION_KEY, JSON.stringify(next));
  } catch {
    /* private mode — the setting does not survive a reload */
  }
}

/**
 * Emoji waiting for each person, keyed by the id they were thrown AT.
 *
 * Kept in `localStorage` rather than in this module, and that is the one thing
 * that makes Servatjoo mode genuinely testable. Each browser tab runs its own
 * copy of this mock, so an in-memory queue means the throw and the rain happen
 * in two different fake servers that cannot see each other. Local storage is
 * shared across tabs of the same browser, so signing in as one person here and
 * another there behaves like two people on two machines.
 */
/** Access administration state — reset on reload, like the rest of the mock. */
const roleMappings: RoleMappingDto[] = [
  {
    id: 'mapping-1',
    groupDn: 'CN=Kudora-HR,OU=Groups,DC=corp,DC=example',
    role: 'HR_ADMIN',
    isActive: true,
    createdAt: new Date().toISOString(),
  },
];
const roleOverrides: RoleOverrideDto[] = [];

const EMOJI_KEY = 'kudora.mock.emoji';

function readEmojiQueue(): Record<string, EmojiBurstDto[]> {
  try {
    const raw = localStorage.getItem(EMOJI_KEY);
    const parsed: unknown = raw === null ? {} : JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, EmojiBurstDto[]>)
      : {};
  } catch {
    return {};
  }
}

function writeEmojiQueue(queue: Record<string, EmojiBurstDto[]>): void {
  try {
    localStorage.setItem(EMOJI_KEY, JSON.stringify(queue));
  } catch {
    /* private mode — the throw simply does not survive */
  }
}

/** Mutable copy, so answering a survey is visible for the rest of the session. */
const surveys = structuredClone(fx.surveys);

/**
 * The admin's survey list, seeded from the one open question so the screen has
 * something in it. `adminSurveys` and `surveys` are the same data from two
 * seats: opening a draft pushes it into `surveys`, closing one withdraws it.
 */
const adminSurveys: AdminSurveyDto[] = fx.surveys.map((s) => ({
  id: s.id,
  slug: s.slug,
  title: s.title,
  description: s.description ?? { en: '', fa: '' },
  status: 'OPEN' as const,
  cadence: 'ONE_OFF' as const,
  opensAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  closesAt: s.closesAt,
  minResponsesToReveal: s.minResponsesToReveal,
  responseCount: s.responseCount ?? 0,
  questions: structuredClone(s.questions),
}));

/** Department names for a rule row, resolved from the shared directory list. */
function departmentName(departmentId: string): I18nText {
  const found = fx.departmentsById.get(departmentId);
  return found ? found.name : { en: 'Unknown', fa: 'نامشخص' };
}

/**
 * The counter's view of a voucher, resolved from the redemptions this session
 * has issued.
 *
 * Every branch here returns the SAME shape with a different `status`, rather
 * than throwing for the unhappy ones. A counter operator with a queue in front
 * of them needs to be told which of "expired", "already served" and "never
 * existed" they are looking at — three failures that mean three different things
 * to the customer, and which a rejected promise would flatten into one red box.
 */
function resolveVoucher(code: string, burn: boolean): VoucherLookup {
  const normalised = code.trim().toUpperCase();
  const row = myRedemptions.find((r) => r.voucher?.code.toUpperCase() === normalised);
  const voucher = row?.voucher;

  if (!row || !voucher) {
    return {
      code: normalised,
      item: { en: '', fa: '' },
      customerName: '',
      expiresAt: new Date().toISOString(),
      status: 'UNKNOWN',
    };
  }

  const base = {
    code: voucher.code,
    item: row.reward.title,
    customerName: me().displayName,
    expiresAt: voucher.expiresAt,
  };

  if (voucher.redeemedAt !== null) return { ...base, status: 'ALREADY_REDEEMED' };
  if (new Date(voucher.expiresAt).getTime() <= Date.now()) return { ...base, status: 'EXPIRED' };

  if (burn) {
    voucher.redeemedAt = new Date().toISOString();
    row.status = 'FULFILLED';
    // The hold becomes a spend. The coins left at issue, so only the held
    // figure moves here — subtracting from `earnedBalance` again would charge
    // the same coffee twice.
    wallet = { ...wallet, heldBalance: Math.max(0, wallet.heldBalance - row.cost) };
  }

  return { ...base, status: 'VALID' };
}


/* ── Settlement state ─────────────────────────────────────────────────────── */

const SETTLED = 'That request has already been settled. Refresh the list.';

/**
 * Suspended accounts, by id.
 *
 * Modelled rather than faked: a suspended person disappears from search and the
 * picker here exactly as they do on the server, so the developer sees the real
 * consequence of pressing the button instead of a row that greys out.
 */
const suspended = new Map<string, { at: string; reason: string }>();

/* ── The change log ───────────────────────────────────────────────────────── */

/**
 * A mock audit trail that the mock's own mutations append to.
 *
 * A static list of pretty rows would let the screen look finished while the
 * filters, the paging and the empty state were never exercised. Here suspending
 * somebody in the mock actually writes the row you then see in the change log,
 * which is the behaviour worth checking before the API is wired up.
 *
 * Ids are ordered like the server's: newest first is the reverse of insertion.
 */
const auditTrail: AuditRow[] = [];
let auditSeq = 0;

function recordMock(entry: {
  action: string;
  entityType: string;
  entityId?: string | null;
  entityLabel?: string | null;
  before?: unknown;
  after?: unknown;
  at?: string;
}): void {
  auditSeq += 1;
  auditTrail.unshift({
    id: `mock-audit-${String(auditSeq).padStart(6, '0')}`,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId ?? null,
    entityLabel: entry.entityLabel ?? null,
    actor: { id: meId(), displayName: me().displayName, avatarUrl: null },
    onBehalfOfId: null,
    before: entry.before ?? null,
    after: entry.after ?? null,
    ip: '10.20.0.14',
    userAgent: 'Mozilla/5.0 (Macintosh) Kudora/dev',
    createdAt: entry.at ?? new Date().toISOString(),
  });
}

/**
 * Enough history to page through and filter. Deliberately mixed: money, access,
 * configuration and a failed sign-in with no actor at all — the row that has to
 * survive a join it does not participate in.
 */
(function seedTrail(): void {
  const hoursAgo = (h: number): string => new Date(Date.now() - h * 3_600_000).toISOString();
  const someone = (i: number) => fx.users[i % fx.users.length];

  for (let i = 0; i < 64; i += 1) {
    const user = someone(i);
    const rotation = i % 8;
    if (rotation === 0) {
      recordMock({
        action: 'auth.login.succeeded',
        entityType: 'User',
        entityId: user?.id ?? null,
        entityLabel: user?.displayName ?? null,
        at: hoursAgo(i * 3),
      });
    } else if (rotation === 1) {
      recordMock({
        action: 'admin.setting.changed',
        entityType: 'Setting',
        entityId: 'kudos.allowance.default',
        before: { value: 100 },
        after: { value: 120 },
        at: hoursAgo(i * 3),
      });
    } else if (rotation === 2) {
      recordMock({
        action: 'settlement.payout.approved',
        entityType: 'VendorPayout',
        entityId: `mock-payout-${i}`,
        after: { coins: 1200 + i * 10, amountToman: (1200 + i * 10) * 5000 },
        at: hoursAgo(i * 3),
      });
    } else if (rotation === 3) {
      recordMock({
        action: 'admin.reward.stock_adjusted',
        entityType: 'Reward',
        entityId: fx.rewards[i % fx.rewards.length]?.id ?? null,
        entityLabel: 'espresso-double',
        before: { stock: 40 },
        after: { stock: 36 },
        at: hoursAgo(i * 3),
      });
    } else if (rotation === 4) {
      recordMock({
        action: 'people.dates.changed',
        entityType: 'User',
        entityId: user?.id ?? null,
        entityLabel: user?.displayName ?? null,
        before: { birthdayOverride: null },
        after: { birthdayOverride: '1994-06-02T12:00:00.000Z' },
        at: hoursAgo(i * 3),
      });
    } else if (rotation === 5) {
      // No actor: the username typed may belong to nobody, and that is exactly
      // the row worth being able to query for.
      auditSeq += 1;
      auditTrail.unshift({
        id: `mock-audit-${String(auditSeq).padStart(6, '0')}`,
        action: 'auth.login.failed',
        entityType: 'User',
        entityId: null,
        entityLabel: null,
        actor: null,
        onBehalfOfId: null,
        before: null,
        after: { username: 'm.karimi', reason: 'bad_password' },
        ip: '192.168.44.7',
        userAgent: 'curl/8.6.0',
        createdAt: hoursAgo(i * 3),
      });
    } else if (rotation === 6) {
      recordMock({
        action: 'admin.redemption.fulfilled',
        entityType: 'Redemption',
        entityId: `mock-redemption-${i}`,
        at: hoursAgo(i * 3),
      });
    } else {
      recordMock({
        action: 'auth.roles.changed',
        entityType: 'User',
        entityId: user?.id ?? null,
        entityLabel: user?.displayName ?? null,
        before: { roles: ['EMPLOYEE'] },
        after: { roles: ['EMPLOYEE', 'HR_ADMIN'] },
        at: hoursAgo(i * 3),
      });
    }
  }
})();

/** In-memory, like the rest of the admin mock: a reload starts the demo over. */
interface MockPayout extends PayoutDto {
  vendorId: string;
}
const mockPayouts: MockPayout[] = [];
const vendorLedger: (VendorLedgerRow & { vendorId: string })[] = [];

/**
 * A handful of sales so the counter history is not empty on first open. Derived
 * from the café rewards rather than invented, so the titles match the catalogue.
 */
const mockSales: (CounterSale & { rewardId: string })[] = fx.rewards
  .filter((r) => r.category === 'CAFE')
  .slice(0, 6)
  .map((reward, i) => ({
    id: `counter-sale-${i}`,
    rewardId: reward.id,
    cost: reward.cost,
    fulfilledAt: new Date(Date.now() - (i + 1) * 3_600_000).toISOString(),
    user: { displayName: fx.users[(i * 3) % fx.users.length]?.displayName ?? 'همکار' },
    reward: { title: reward.title },
    voucher: { redeemedBy: { displayName: MOCK_OPERATOR.displayName } },
  }));

/** The supplier the signed-in operator acts for, resolved the way the API does. */
function operatorVendor(): (typeof adminVendors)[number] | undefined {
  const userId = meId();
  return adminVendors.find((v) => v.operators.some((o) => o.user.id === userId));
}

/**
 * Read straight from the settings the admin screen writes, so switching payouts
 * off or editing the rate in one tab is visible at the counter in the next —
 * which is the whole point of having a mock that behaves like the server.
 */
function payoutConfig(): { enabled: boolean; tomanPerKudo: number; minimumCoins: number } {
  const read = (key: string, fallback: number): number => {
    const value = settingValues.get(key);
    return typeof value === 'number' ? value : fallback;
  };
  return {
    enabled: settingValues.get('payout.enabled') !== false,
    tomanPerKudo: read('payout.tomanPerKudo', 1_000),
    minimumCoins: read('payout.minimumCoins', 100),
  };
}

function postVendorLedger(
  vendor: (typeof adminVendors)[number],
  type: VendorLedgerType,
  delta: number,
  refId: string,
): void {
  vendor.coinBalance += delta;
  vendorLedger.unshift({
    id: `vendor-ledger-${vendorLedger.length + 1}`,
    vendorId: vendor.id,
    type,
    delta,
    balanceAfter: vendor.coinBalance,
    note: null,
    refType: 'VendorPayout',
    refId,
    createdAt: new Date().toISOString(),
  });
}

/** Cancel and reject differ only in the label; the refund is identical. */
function releasePayout(payout: MockPayout, next: 'CANCELLED' | 'REJECTED', note: string | null): void {
  const vendor = adminVendors.find((v) => v.id === payout.vendorId);
  payout.status = next;
  payout.decisionNote = note;
  payout.decidedAt = new Date().toISOString();
  payout.decidedBy = { displayName: me().displayName };
  if (vendor !== undefined) {
    postVendorLedger(vendor, 'PAYOUT_REFUND', payout.coins, payout.id);
    vendor.heldBalance -= payout.coins;
  }
}

function payoutsOf(vendorId: string): PayoutDto[] {
  return mockPayouts
    .filter((p) => p.vendorId === vendorId)
    .map(({ vendorId: _vendorId, ...row }) => structuredClone(row));
}

function payoutRefusalMessage(check: { reason: string; minimumCoins?: number }): string {
  switch (check.reason) {
    case 'PAYOUTS_DISABLED':
      return 'Payouts are not switched on.';
    case 'NO_BANK_DETAILS':
      return 'No bank account is on file for this supplier.';
    case 'BELOW_MINIMUM':
      return `That is below the minimum payout (${check.minimumCoins ?? 0}).`;
    case 'INSUFFICIENT_BALANCE':
      return 'That is more than the available balance.';
    default:
      return 'That is not a valid amount.';
  }
}

export const mockClient: KudoraApi = {
  login({ username, password }: LoginInput): Promise<AuthSession> {
    const session = resolveDemoAccount(username);
    /**
     * The password is checked for PRESENCE and then ignored, and the asymmetry
     * is deliberate. Accepting an empty password would mean the login form's
     * required-field handling never runs in development; pretending to verify
     * one would mean writing a fake credential check, which is the kind of code
     * that gets copied somewhere it matters.
     */
    if (session === null || password.length === 0) {
      return Promise.reject(new Error('mock: unknown demo account'));
    }
    setMockSession(session);
    return delay({
      user: withAvatar({ ...fx.userDetail(session.seed), roles: session.roles }),
      accessToken: 'mock-access-token',
      impersonatedBy: null,
    });
  },

  logout(): Promise<void> {
    setMockSession(null);
    return delay(undefined, 80);
  },

  restoreSession(): Promise<AuthSession | null> {
    const session = getMockSession();
    if (session === null) return Promise.resolve(null);
    return delay({
      user: withAvatar({ ...fx.userDetail(session.seed), roles: session.roles }),
      accessToken: 'mock-access-token',
      impersonatedBy: null,
    });
  },

  markReleaseNotesSeen: () => delay({ release: 'mock' }),

  getMe(): Promise<MeBundle> {
    return delay({
      ...fx.meBundle,
      user: signedInUser(),
      wallet,
      unreadNotifications: notifications.filter((n) => n.readAt === null).length,
    });
  },

  getFeed(query: FeedQuery): Promise<Page<RecognitionDto>> {
    const tagSlugs = query.tagSlugs ?? [];
    const all = feed
      .filter(visibleToMe)
      .filter((r) => matchesScope(r, query))
      .filter((r) => tagSlugs.length === 0 || r.tags.some((t) => tagSlugs.includes(t.slug)));

    const start = query.cursor ? Number(query.cursor) : 0;
    const limit = query.limit ?? PAGE_SIZE;
    // Avatars applied here rather than baked into the fixture: an upload happens
    // after module load, and possibly in another tab.
    const items = all
      .slice(start, start + limit)
      .map((r) => ({ ...r, sender: withAvatar(r.sender), receiver: withAvatar(r.receiver) }));
    const next = start + limit < all.length ? String(start + limit) : null;

    return delay({ items, nextCursor: next });
  },

  getRecognition(id: string): Promise<RecognitionDto> {
    const found = feed.find((r) => r.id === id);
    if (!found) return Promise.reject(new Error(`mock: no recognition ${id}`));
    return delay(found);
  },

  createRecognition(input: CreateRecognitionInput): Promise<RecognitionDto[]> {
    const cost = input.amount * input.receiverIds.length;
    if (cost > wallet.givingBalance) {
      return Promise.reject(new Error('INSUFFICIENT_GIVING_BALANCE'));
    }

    const chosenTags = fx.tags.filter((t) => input.tagIds.includes(t.id));
    // Effective multiplier is the best of the chosen tags, snapshotted at send.
    const multiplierBps = chosenTags.reduce((max, t) => Math.max(max, t.multiplierBps), 10000);

    const created = input.receiverIds.map<RecognitionDto>((receiverId) => {
      const receiver = fx.usersById.get(receiverId);
      if (!receiver) throw new Error(`mock: no user ${receiverId}`);

      const bonus = Math.floor((input.amount * multiplierBps) / 10000 + 0.5) - input.amount;
      const face = input.amount + bonus;

      // The receiver here is somebody else, so their pair ledger is not ours to
      // track; we run the rule anyway so the shape of the response is right.
      const { spendable, forfeited } = applyPairCap({
        faceValue: face,
        alreadySpendable: 0,
        cap: ANTI_TRADING_DEFAULTS.pairSpendableCapPerSeason,
      });

      return {
        id: `0192f3a1-reco-7000-8000-${String(nextId++).padStart(12, '0')}`,
        batchId: input.receiverIds.length > 1 ? `batch-${nextId}` : null,
        sender: me(),
        receiver,
        amount: input.amount,
        bonusAmount: bonus,
        multiplierBps,
        message: input.message,
        visibility: input.visibility,
        origin: 'web',
        editedAt: null,
        editCount: 0,
        spendableAmount: spendable,
        forfeitedAmount: forfeited,
        reactionCount: 0,
        commentCount: 0,
        createdAt: new Date().toISOString(),
        tags: chosenTags,
        reactions: [],
      };
    });

    feed = [...created, ...feed];
    wallet = {
      ...wallet,
      givingBalance: wallet.givingBalance - cost,
      lifetimeGiven: wallet.lifetimeGiven + cost,
      updatedAt: new Date().toISOString(),
    };

    return delay(created, 420);
  },

  toggleReaction(recognitionId: string, emoji: string): Promise<RecognitionDto> {
    const index = feed.findIndex((r) => r.id === recognitionId);
    if (index < 0) return Promise.reject(new Error(`mock: no recognition ${recognitionId}`));

    const current = feed[index]!;
    const existing = current.reactions.find((x) => x.emoji === emoji);

    const reactions = existing
      ? current.reactions
          .map((x) =>
            x.emoji === emoji ? { ...x, mine: !x.mine, count: x.count + (x.mine ? -1 : 1) } : x,
          )
          .filter((x) => x.count > 0)
      : [...current.reactions, { emoji, count: 1, mine: true }];

    const updated: RecognitionDto = {
      ...current,
      reactions,
      reactionCount: reactions.reduce((sum, x) => sum + x.count, 0),
    };

    feed = feed.map((r, i) => (i === index ? updated : r));
    return delay(updated, 140);
  },

  getTags(): Promise<TagDto[]> {
    /**
     * Derived from the ADMIN list, not from the fixtures.
     *
     * These used to be two arrays — `fx.tags` for the give flow and a `.map()`
     * of it for the admin screen — so a label created or retired in
     * configuration never reached the flow it configures. Against the real API
     * both are one table, which means the mock was modelling a product that
     * behaves differently from the one being shipped: the create button
     * "worked", the list updated, and the change was invisible everywhere it
     * mattered. Two sources of truth for one noun is the bug, not the wiring.
     */
    return delay(
      structuredClone(adminTags)
        .filter((tag) => tag.isActive)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map(({ _count, suggestedAmount, ...tag }) => {
          void _count;
          void suggestedAmount;
          return tag;
        }),
    );
  },

  searchUsers(query: string): Promise<UserSummary[]> {
    const q = query.trim().toLowerCase();
    const pool = fx.users
      .filter((u) => u.id !== meId() && !suspended.has(u.id))
      .map(withAvatar);
    if (!q) return delay(pool.slice(0, 8), 120);
    return delay(
      pool
        .filter(
          (u) =>
            u.displayName.toLowerCase().includes(q) ||
            u.samAccountName.toLowerCase().includes(q) ||
            (u.title ?? '').toLowerCase().includes(q),
        )
        .slice(0, 8),
      120,
    );
  },

  getComments: (recognitionId: string) =>
    delay(structuredClone(mockComments.get(recognitionId) ?? []), 100),

  addComment: (recognitionId: string, body: string) => {
    const author = me();
    const comment: CommentDto = {
      id: `comment-${nextId++}`,
      recognitionId,
      body,
      createdAt: new Date().toISOString(),
      user: withAvatar(author),
    };
    mockComments.set(recognitionId, [...(mockComments.get(recognitionId) ?? []), comment]);
    // The count on the card is a cache of the thread, here as on the server.
    const row = feed.find((r) => r.id === recognitionId);
    if (row) row.commentCount += 1;
    return delay(structuredClone(comment));
  },

  removeComment: (recognitionId: string, commentId: string) => {
    const thread = mockComments.get(recognitionId) ?? [];
    const next = thread.filter((c) => c.id !== commentId);
    mockComments.set(recognitionId, next);
    const row = feed.find((r) => r.id === recognitionId);
    if (row && next.length !== thread.length) row.commentCount -= 1;
    return delay(undefined);
  },

  getMyDates: () => delay(datesFor(meId())),

  updateMyDates: (input: UpdateDatesInput) => {
    // No joinedAt here, matching the server: the shape simply does not carry it.
    const { joinedAt: _ignored, ...selfEditable } = input;
    void _ignored;
    return delay(applyDates(meId(), selfEditable));
  },

  getPersonDates: (userId: string) => delay(datesFor(userId)),

  updatePersonDates: (userId: string, input: UpdateDatesInput) => {
    if (input.joinedAt != null && new Date(input.joinedAt).getTime() > Date.now()) {
      return Promise.reject(new Error('A joining date cannot be in the future.'));
    }
    return delay(applyDates(userId, input));
  },

  getSuspendedUsers(): Promise<SuspendedUserDto[]> {
    return delay(
      [...suspended.entries()].map(([id, row]) => {
        const user = fx.usersById.get(id);
        return {
          id,
          displayName: user?.displayName ?? 'Unknown',
          samAccountName: user?.samAccountName ?? 'unknown',
          avatarUrl: avatarFor(id, user?.avatarUrl ?? null),
          isActive: true,
          suspendedAt: row.at,
          suspendedReason: row.reason,
          suspendedBy: { id: meId(), displayName: me().displayName },
        };
      }),
    );
  },

  suspendUser(userId: string, reason: string): Promise<void> {
    if (userId === meId()) {
      return Promise.reject(new Error('You cannot suspend your own account.'));
    }
    if (suspended.has(userId)) {
      return Promise.reject(new Error('That account is already suspended.'));
    }
    suspended.set(userId, { at: new Date().toISOString(), reason });
    recordMock({
      action: 'admin.user.suspended',
      entityType: 'User',
      entityId: userId,
      entityLabel: fx.usersById.get(userId)?.displayName ?? null,
      after: { reason },
    });
    return delay(undefined);
  },

  restoreUser(userId: string): Promise<void> {
    if (!suspended.has(userId)) {
      return Promise.reject(new Error('That account is not suspended.'));
    }
    suspended.delete(userId);
    recordMock({
      action: 'admin.user.restored',
      entityType: 'User',
      entityId: userId,
      entityLabel: fx.usersById.get(userId)?.displayName ?? null,
    });
    return delay(undefined);
  },

  getAuditActions(): Promise<AuditActionGroup[]> {
    // Every action the trail could hold, grouped by prefix — the same contract
    // the server offers, so a filter that finds nothing here is a filter that
    // finds nothing there rather than a gap in the fixture.
    const groups = new Map<string, Set<string>>();
    for (const action of AUDIT_ACTION_LIST) {
      const group = action.split('.')[0] ?? 'other';
      groups.set(group, (groups.get(group) ?? new Set()).add(action));
    }
    return delay(
      [...groups.entries()]
        .map(([group, actions]) => ({ group, actions: [...actions].sort() }))
        .sort((a, b) => a.group.localeCompare(b.group)),
    );
  },

  getAuditLog(filters: AuditFilters, cursor?: string): Promise<AuditPage> {
    const from = filters.from === undefined || filters.from === '' ? null : `${filters.from}T00:00:00.000Z`;
    // Inclusive at both ends: "up to the 12th" means the whole of the 12th.
    const to = filters.to === undefined || filters.to === '' ? null : `${filters.to}T23:59:59.999Z`;

    const matched = auditTrail.filter((row) => {
      if (filters.action !== undefined && filters.action !== '') {
        const ok = filters.action.endsWith('.')
          ? row.action.startsWith(filters.action)
          : row.action === filters.action;
        if (!ok) return false;
      }
      if (filters.entityType !== undefined && filters.entityType !== '' && row.entityType !== filters.entityType) {
        return false;
      }
      if (filters.actorId !== undefined && filters.actorId !== '' && row.actor?.id !== filters.actorId) return false;
      if (from !== null && row.createdAt < from) return false;
      if (to !== null && row.createdAt > to) return false;
      return true;
    });

    const start = cursor === undefined ? 0 : matched.findIndex((r) => r.id === cursor) + 1;
    const page = matched.slice(start, start + 50);
    return delay({
      rows: page,
      nextCursor: start + page.length < matched.length ? (page.at(-1)?.id ?? null) : null,
    });
  },

  getEntityAudit(entityType: string, entityId: string): Promise<AuditPage> {
    return delay({
      rows: auditTrail.filter((r) => r.entityType === entityType && r.entityId === entityId).slice(0, 50),
      nextCursor: null,
    });
  },

  getPeople(query: string, department?: string): Promise<UserSummary[]> {
    const q = query.trim().toLowerCase();
    return delay(
      fx.users
        .filter((u) => !suspended.has(u.id))
        .map(withAvatar)
        .filter((u) => department === undefined || u.department?.slug === department)
        .filter(
          (u) =>
            q === '' ||
            u.displayName.toLowerCase().includes(q) ||
            u.samAccountName.toLowerCase().includes(q) ||
            (u.title ?? '').toLowerCase().includes(q),
        )
        .sort((a, b) => a.displayName.localeCompare(b.displayName, 'fa')),
      120,
    );
  },

  getRecentRecipients(): Promise<UserSummary[]> {
    const seen = new Map<string, UserSummary>();
    for (const r of feed) {
      if (r.sender.id !== meId()) continue;
      if (!seen.has(r.receiver.id)) seen.set(r.receiver.id, withAvatar(r.receiver));
    }
    for (const u of fx.users) {
      if (seen.size >= 6) break;
      if (u.id !== meId()) seen.set(u.id, withAvatar(u));
    }
    return delay([...seen.values()].slice(0, 6), 120);
  },

  getNotifications(): Promise<NotificationDto[]> {
    /*
     * The same order the API serves: unread first, each group newest first.
     *
     * This returned the fixture array as declared, which is not sorted at all —
     * so the page showed 9h ago above 7h ago and put a 20h-old item below both.
     * The fixtures are LEFT out of order on purpose now: a mock whose data is
     * pre-sorted proves nothing about the screen that renders it.
     */
    const newestFirst = (a: NotificationDto, b: NotificationDto): number =>
      Date.parse(b.createdAt) - Date.parse(a.createdAt);

    return delay([
      ...notifications.filter((n) => n.readAt === null).sort(newestFirst),
      ...notifications.filter((n) => n.readAt !== null).sort(newestFirst),
    ]);
  },

  markNotificationsRead(): Promise<void> {
    const now = new Date().toISOString();
    notifications = notifications.map((n) => (n.readAt ? n : { ...n, readAt: now }));
    return delay(undefined, 80);
  },

  getLeaderboard(range: LeaderboardRange): Promise<LeaderboardRow[]> {
    /*
     * The narrower the window, the smaller the numbers — the mock has one set of
     * rows and scales them rather than carrying three fixtures that would drift.
     * The ORDER is left alone: a board whose ranking changed with the tab would
     * look like three real boards, and this one is not.
     */
    const share = range === 'month' ? 0.18 : range === 'year' ? 0.74 : 1;
    return delay(
      fx.leaderboard.map((row) => ({
        ...row,
        user: withAvatar(row.user),
        earned: Math.round(row.earned * share),
        given: Math.round(row.given * share),
      })),
    );
  },

  getRewards(): Promise<RewardDto[]> {
    // Same rule as `getTags`: the storefront is the admin catalogue, filtered
    // to what is actually listed. A reward created in configuration has to
    // appear in the store without a reload.
    return delay(
      structuredClone(adminRewards)
        .filter((reward) => reward.isActive)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map(({ _count, lowStockAt, visibleToDepartmentIds, vendor, ...reward }) => {
          void _count;
          void lowStockAt;
          void visibleToDepartmentIds;
          void vendor;
          return reward;
        }),
    );
  },

  getProfile(userId: string): Promise<ProfileBundle> {
    const user = fx.usersById.get(userId);
    if (!user) return Promise.reject(new Error(`mock: no user ${userId}`));

    // Mirrors the server's deliberate asymmetry: the TIMELINE is filtered by
    // visibility, the TOTALS are not. Getting this wrong in the mock would hide the
    // one behaviour the profile screen most needs to render correctly.
    const received = feed.filter((r) => r.receiver.id === userId);
    const sent = feed.filter((r) => r.sender.id === userId);
    const timeline = received.filter(
      (r) =>
        r.visibility === 'PUBLIC' ||
        r.sender.id === meId() ||
        r.receiver.id === meId(),
    );

    const counts = new Map<string, number>();
    for (const r of received) for (const t of r.tags) counts.set(t.slug, (counts.get(t.slug) ?? 0) + 1);

    const joinedAt = me().joinedAt;

    return delay<ProfileBundle>({
      user: {
        id: user.id,
        samAccountName: user.samAccountName,
        displayName: user.displayName,
        title: user.title,
        avatarUrl: avatarFor(user.id, user.avatarUrl),
        hasDirectoryPhoto: user.hasDirectoryPhoto,
        department: user.department,
        manager: null,
        isActive: true,
        joinedAt,
        birthday: userId === meId() ? '1992-05-12' : null,
      },
      milestones: {
        yearsOfService: Math.max(
          0,
          new Date().getUTCFullYear() - new Date(joinedAt).getUTCFullYear(),
        ),
        recognitionsReceived: received.length,
        recognitionsGiven: sent.length,
        distinctColleagues: new Set(received.map((r) => r.sender.id)).size,
      },
      earned: received.reduce((sum, r) => sum + r.amount + r.bonusAmount, 0),
      given: sent.reduce((sum, r) => sum + r.amount, 0),
      streak: userId === meId() ? { current: 4, longest: 7 } : null,
      badges: userId === meId() ? fx.badges : [],
      recognitions: timeline,
      tagMix: Object.fromEntries([...counts].sort((a, b) => b[1] - a[1])),
    });
  },

  /**
   * Accepts anything the browser calls an image.
   *
   * The mock deliberately does NOT reimplement magic-byte detection or EXIF
   * stripping — those are server properties with their own tests, and a second
   * implementation here would drift and give false confidence. What it does model is
   * the size limit, because that is the error a developer will actually hit.
   */
  uploadAvatar: async (file: Blob) => {
    if (file.size > 2 * 1024 * 1024) {
      throw new Error(`That image is ${Math.round(file.size / 1024)}KB. The limit is 2048KB.`);
    }
    // Type checked from the FIRST BYTES, not from `file.type`, which is supplied
    // by the browser from the file extension and is therefore a claim rather than
    // a fact. The server does the authoritative check; doing the same kind of
    // check here means a developer meets the same refusal.
    const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    if (sniffImageType(head) === null) {
      throw new Error('That file is not a PNG or JPEG image.');
    }

    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        // `readAsDataURL` always yields a string; the union exists because the
        // same reader can produce an ArrayBuffer from a different method.
        const result = reader.result;
        if (typeof result === 'string') resolve(result);
        else reject(new Error('Could not read that file.'));
      };
      reader.onerror = () => reject(new Error('Could not read that file.'));
      reader.readAsDataURL(file);
    });

    const avatars = readAvatars();
    avatars[meId()] = dataUrl;
    writeAvatars(avatars);

    return delay({
      avatarUrl: dataUrl,
      width: 512,
      height: 512,
      byteSize: file.size,
      strippedBytes: 0,
    });
  },

  removeAvatar: () => {
    const avatars = readAvatars();
    writeAvatars(Object.fromEntries(Object.entries(avatars).filter(([id]) => id !== meId())));
    return delay(undefined);
  },

  /**
   * Celebrations, generated relative to the real clock.
   *
   * Deliberately not a frozen fixture: "today" is the entire point of this rail, so
   * a hardcoded date would leave it rendering the empty state on every day but one
   * — and the empty state is the one view that needs the LEAST design attention.
   */
  getCelebrations: () => {
    const at = (offsetDays: number): string => {
      const d = new Date(Date.now() + offsetDays * 864e5);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    const person = (index: number): Celebrant => {
      const u = fx.users[index % fx.users.length]!;
      return { id: u.id, displayName: u.displayName, avatarUrl: u.avatarUrl, title: u.title };
    };

    return delay<CelebrationsBundle>({
      timezone: 'Asia/Tehran',
      today: { date: at(0), birthdays: [person(1)], anniversaries: [] },
      upcoming: [
        { date: at(1), birthdays: [person(2)], anniversaries: [] },
        {
          date: at(3),
          birthdays: [],
          // A milestone year, so the emphasised variant is visible in development.
          anniversaries: [{ user: person(3), years: 5 }],
        },
      ],
    });
  },

  getVendors: () =>
    // Ditto: the storefront filter list is the admin supplier list, minus the
    // retired ones and minus the contact details a browsing employee has no
    // business seeing.
    delay(
      structuredClone(adminVendors)
        .filter((v) => v.isActive)
        .map((v) => ({
          id: v.id,
          slug: v.slug,
          name: v.name,
          description: v.description,
          logoUrl: v.logoUrl,
          // The storefront's count is of ACTIVE rewards; the admin's `_count`
          // is of all of them, retired included. Two different questions.
          rewardCount: adminRewards.filter((r) => r.vendorId === v.id && r.isActive).length,
        })),
    ),

  requestRedemption: (rewardId: string, notes: string | null = null) => {
    const reward = fx.rewards.find((r) => r.id === rewardId);
    if (!reward) return Promise.reject(new Error(`mock: no reward ${rewardId}`));
    if (wallet.earnedBalance < reward.cost) {
      return Promise.reject(
        new Error(`That costs ${reward.cost}ᵏ but you have ${wallet.earnedBalance}ᵏ`),
      );
    }

    const isInstant = reward.fulfillmentType === 'INSTANT_VOUCHER';
    const status: RedemptionStatus = reward.requiresApproval ? 'REQUESTED' : 'APPROVED';
    const id = `redemption-${nextId++}`;

    // The hold. Coins leave now, not at approval.
    wallet = {
      ...wallet,
      earnedBalance: wallet.earnedBalance - reward.cost,
      heldBalance: wallet.heldBalance + reward.cost,
    };

    const row: MyRedemptionDto = {
      id,
      cost: reward.cost,
      status,
      notes,
      decisionNote: null,
      createdAt: new Date().toISOString(),
      reward: {
        id: reward.id,
        slug: reward.slug,
        title: reward.title,
        category: reward.category,
      },
      voucher: isInstant
        ? {
            // Shaped like a code a person types at a counter, not like a mock
            // id: the counter screen's whole job is reading one of these off a
            // phone, and `MOCK0001` would never exercise the grouping.
            code: `KD-${String(4000 + nextId).slice(0, 4)}-${String(nextId % 100).padStart(2, '0')}`,
            expiresAt: new Date(Date.now() + (reward.voucherTtlMinutes ?? 15) * 60_000).toISOString(),
            redeemedAt: null,
          }
        : null,
    };
    myRedemptions.unshift(row);

    if (status === 'REQUESTED') {
      queue = [
        {
          id,
          cost: reward.cost,
          status,
          notes,
          decisionNote: null,
          createdAt: row.createdAt,
          user: {
            id: meId(),
            displayName: me().displayName,
            samAccountName: me().samAccountName,
          },
          reward: { id: reward.id, slug: reward.slug, title: reward.title, cost: reward.cost },
          approver: null,
        },
        ...queue,
      ];
    }

    return delay<RequestRedemptionResult>({
      redemptionId: id,
      status,
      cost: reward.cost,
      voucher: row.voucher === null ? null : { code: row.voucher.code, expiresAt: row.voucher.expiresAt },
      remainingBalance: wallet.earnedBalance,
    });
  },

  getMyRedemptions: () => delay(structuredClone(myRedemptions)),

  cancelRedemption: (id: string) => {
    const row = myRedemptions.find((r) => r.id === id);
    if (!row) return Promise.reject(new Error(`mock: no redemption ${id}`));
    if (row.status !== 'REQUESTED') {
      return Promise.reject(new Error('That request can no longer be withdrawn'));
    }
    row.status = 'CANCELLED';
    // The hold comes back.
    wallet = {
      ...wallet,
      earnedBalance: wallet.earnedBalance + row.cost,
      heldBalance: Math.max(0, wallet.heldBalance - row.cost),
    };
    queue = queue.filter((q) => q.id !== id);
    return delay(undefined);
  },

  getRedemptionQueue: (status?: RedemptionStatus) =>
    delay(structuredClone(status === undefined ? queue : queue.filter((q) => q.status === status))),

  exportRedemptionsCsv: () => {
    const header = 'id,who,item,cost,status,requested_at';
    const lines = queue.map((row) =>
      [
        row.id,
        // Quoted: display names routinely contain the separator's cousins, and
        // a CSV that breaks on the first Persian comma is not an export.
        `"${row.user.displayName.replaceAll('"', '""')}"`,
        `"${row.reward.title.en.replaceAll('"', '""')}"`,
        row.cost,
        row.status,
        row.createdAt,
      ].join(','),
    );
    return delay([header, ...lines].join('\n'));
  },

  decideRedemption: (id: string, decision: 'approve' | 'reject', note: string | null) => {
    const row = queue.find((q) => q.id === id);
    if (!row) return Promise.reject(new Error('That request is already decided'));
    row.status = decision === 'approve' ? 'APPROVED' : 'REJECTED';
    row.decisionNote = note;

    const mine = myRedemptions.find((r) => r.id === id);
    if (mine) {
      mine.status = row.status;
      mine.decisionNote = note;
      // Rejecting returns the coins; approving moves nothing — they left at hold.
      if (decision === 'reject') {
        wallet = {
          ...wallet,
          earnedBalance: wallet.earnedBalance + mine.cost,
          heldBalance: Math.max(0, wallet.heldBalance - mine.cost),
        };
      }
    }
    queue = queue.filter((q) => q.id !== id);
    return delay(undefined);
  },

  bulkDecideRedemptions: async (ids: string[], decision: 'APPROVE' | 'REJECT', note: string | null) => {
    const results: BulkDecisionResult['results'] = [];
    for (const id of ids) {
      try {
        await mockClient.decideRedemption(id, decision === 'APPROVE' ? 'approve' : 'reject', note);
        results.push({ id, ok: true });
      } catch {
        results.push({ id, ok: false, reason: 'Already decided' });
      }
    }
    return { applied: results.filter((r) => r.ok).length, results };
  },

  /* ── admin (feature 3) ─────────────────────────────────────────────────── */

  getAdminSettings: () => delay(settingsBundle()),

  resetRecognitionLimits: () => {
    // The mock keeps no send history, so there is nothing here to un-count. What
    // it models is the OUTCOME the screen needs: a timestamp that comes back in
    // the bundle, so "last cleared" renders the way it will against the API.
    limitsResetAt = new Date().toISOString();
    return delay({ resetAt: limitsResetAt }, 120);
  },

  /**
   * Validates the same way the server does, including the cross-key rule.
   *
   * A mock that accepted anything would let the admin screen ship with no error
   * path at all — and the error path is most of what this screen is: a settings
   * form whose only interesting states are "refused, and here is which field".
   */
  updateAdminSettings: (updates: Record<string, unknown>) => {
    const effective = (key: string): unknown =>
      key in updates ? updates[key] : settingValues.get(key);

    for (const [key, value] of Object.entries(updates)) {
      const definition = MOCK_SETTINGS.find((d) => d.key === key);
      if (definition === undefined) {
        return Promise.reject(new Error(`Not an editable setting: ${key}`));
      }
      if (definition.kind === 'boolean' && typeof value !== 'boolean') {
        return Promise.reject(new Error(`${key} must be true or false`));
      }
      if (definition.kind === 'int' && !Number.isInteger(value)) {
        return Promise.reject(new Error(`${key} must be a whole number`));
      }
    }

    const min = effective('recognition.minAmount');
    const max = effective('recognition.maxAmount');
    if (typeof min === 'number' && typeof max === 'number' && min > max) {
      return Promise.reject(new Error('The smallest send cannot exceed the largest send'));
    }

    for (const [key, value] of Object.entries(updates)) {
      settingValues.set(key, value);
      savedKeys.add(key);
    }
    return delay(settingsBundle());
  },

  getDepartments: () => delay(structuredClone(fx.departments)),

  getAllowanceAdmin: () => delay(structuredClone(allowance)),

  previewAllowance: (userId: string) => {
    const user = fx.usersById.get(userId);
    if (!user) return Promise.reject(new Error(`mock: no user ${userId}`));

    const override = allowance.overrides.find((o) => o.userId === userId);
    if (override) {
      return delay<AllowancePreview>({
        amount: override.amount,
        tier: 'USER',
        sourceId: override.id,
        reason: override.reason,
        user: { id: user.id, displayName: user.displayName, departmentId: null, roles: ['EMPLOYEE'] },
      });
    }
    return delay<AllowancePreview>({
      amount: allowance.companyDefault,
      tier: 'DEFAULT',
      sourceId: null,
      reason: null,
      user: { id: user.id, displayName: user.displayName, departmentId: null, roles: ['EMPLOYEE'] },
    });
  },

  setAllowanceOverride: (input: { userId: string; amount: number; reason: string }) => {
    const user = fx.usersById.get(input.userId);
    if (!user) return Promise.reject(new Error(`mock: no user ${input.userId}`));
    if (input.reason.trim().length < 10) {
      return Promise.reject(new Error('An override needs a reason somebody can read later'));
    }

    const row: AllowanceOverrideDto = {
      id: `override-${input.userId}`,
      userId: input.userId,
      amount: input.amount,
      reason: input.reason,
      updatedAt: new Date().toISOString(),
      user: {
        id: user.id,
        displayName: user.displayName,
        samAccountName: user.displayName.toLowerCase().replace(/\s+/g, '.'),
        isActive: true,
      },
    };
    // One per person, replaced rather than accumulated — same as the unique
    // constraint on the real table.
    allowance.overrides = [row, ...allowance.overrides.filter((o) => o.userId !== input.userId)];
    return delay(row);
  },

  clearAllowanceOverride: (userId: string) => {
    allowance.overrides = allowance.overrides.filter((o) => o.userId !== userId);
    return delay(undefined);
  },

  getAdminRewards: () => delay(structuredClone(adminRewards)),

  updateAdminReward: (id: string, input: UpdateRewardInput) => {
    const reward = adminRewards.find((r) => r.id === id);
    if (!reward) return Promise.reject(new Error(`mock: no reward ${id}`));

    // The same coherence rule the server checks against the merged row, so the
    // error path is reachable in development rather than only in production.
    const merged = { ...reward, ...input };
    if (merged.fulfillmentType === 'INSTANT_VOUCHER' && merged.requiresApproval) {
      return Promise.reject(
        new Error('An instant voucher cannot need approval — the code is issued straight away'),
      );
    }
    Object.assign(reward, input);
    return delay(structuredClone(reward));
  },

  adjustRewardStock: (id: string, input: AdjustStockInput) => {
    const reward = adminRewards.find((r) => r.id === id);
    if (!reward) return Promise.reject(new Error(`mock: no reward ${id}`));
    if (reward.stock === null) {
      return Promise.reject(new Error('That reward has unlimited stock.'));
    }
    if (reward.stock + input.delta < 0) {
      return Promise.reject(new Error(`That would take stock below zero — there are ${reward.stock} left`));
    }
    reward.stock += input.delta;
    return delay({ id: reward.id, stock: reward.stock });
  },

  retireAdminReward: (id: string) => {
    const reward = adminRewards.find((r) => r.id === id);
    if (!reward) return Promise.reject(new Error(`mock: no reward ${id}`));
    reward.isActive = false;
    return delay(structuredClone(reward));
  },

  getAdminVendors: () => delay(structuredClone(adminVendors)),

  updateAdminVendor: (id: string, input: UpdateVendorInput) => {
    const vendor = adminVendors.find((v) => v.id === id);
    if (!vendor) return Promise.reject(new Error(`mock: no vendor ${id}`));
    Object.assign(vendor, input);
    return delay(structuredClone(vendor));
  },

  retireAdminVendor: (id: string) => {
    const vendor = adminVendors.find((v) => v.id === id);
    if (!vendor) return Promise.reject(new Error(`mock: no vendor ${id}`));
    // Same rule as the server: a supplier with rewards is retired, never deleted —
    // deleting one would orphan a catalogue people have already redeemed against.
    if (vendor._count.rewards > 0) {
      vendor.isActive = false;
      return delay({ deleted: false });
    }
    adminVendors.splice(adminVendors.indexOf(vendor), 1);
    return delay({ deleted: true });
  },

  getOpenSurveys: () => delay(structuredClone(surveys)),

  submitSurvey: (surveyId: string, _answers) => {
    const survey = surveys.find((s) => s.id === surveyId);
    if (!survey) return Promise.reject(new Error(`mock: no survey ${surveyId}`));
    /**
     * The answers are accepted and then DISCARDED, which is the mock behaving
     * exactly like the product it stands in for: no endpoint anywhere returns
     * who said what, so there is nothing for this screen to read back and
     * nothing here worth storing. What changes is the count and the fact that
     * you have now answered.
     */
    survey.hasResponded = true;
    survey.responseCount = (survey.responseCount ?? 0) + 1;
    return delay(undefined);
  },

  lookupVoucher: (code: string) => delay(resolveVoucher(code, false)),
  burnVoucher: (code: string) => delay(resolveVoucher(code, true)),

  getModeration: () => delay(readModeration()),

  updateModeration: (input) => {
    const next = { ...readModeration(), ...input };
    writeModeration(next);
    return delay(next);
  },

  sendEmoji: (userId: string, emoji: string) => {
    const config = readModeration();
    if (!config.servatjooEnabled) {
      return Promise.reject(new Error('Servatjoo mode is off'));
    }
    if (config.forbiddenEmojis.includes(emoji)) {
      return Promise.reject(new Error('That emoji is not allowed'));
    }
    // Queued for the TARGET, the way the real endpoint would. Throwing at
    // yourself is allowed and harmless — it is also the quickest way to see
    // what the rain looks like without a second tab.
    const queue = readEmojiQueue();
    queue[userId] = [
      ...(queue[userId] ?? []),
      {
        id: `burst-${nextId++}`,
        emoji,
        from: { id: meId(), displayName: me().displayName },
        createdAt: new Date().toISOString(),
      },
    ];
    writeEmojiQueue(queue);
    return delay(undefined, 120);
  },

  claimEmojiBursts: () => {
    const queue = readEmojiQueue();
    const mine = queue[meId()] ?? [];
    // Claiming CLEARS them: the rain plays once. Leaving them queued would mean
    // a burst on every navigation for the rest of the day. Rebuilt without the
    // key rather than `delete`d — same result, and it keeps the shape stable.
    const rest = Object.fromEntries(Object.entries(queue).filter(([id]) => id !== meId()));
    writeEmojiQueue(rest);
    return delay(mine, 120);
  },

  getRoleMappings: () => delay(structuredClone(roleMappings)),

  createRoleMapping: (input: { groupDn: string; role: Role }) => {
    if (roleMappings.some((m) => m.groupDn === input.groupDn)) {
      return Promise.reject(new Error('That group is already mapped'));
    }
    const mapping: RoleMappingDto = {
      id: `mapping-${nextId++}`,
      groupDn: input.groupDn,
      role: input.role,
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    roleMappings.push(mapping);
    return delay(structuredClone(mapping));
  },

  updateRoleMapping: (id: string, input: { role?: Role; isActive?: boolean }) => {
    const mapping = roleMappings.find((m) => m.id === id);
    if (!mapping) return Promise.reject(new Error(`mock: no mapping ${id}`));
    Object.assign(mapping, input);
    return delay(structuredClone(mapping));
  },

  getRoleOverrides: () => delay(structuredClone(roleOverrides)),

  grantRoleOverride: (input: { userId: string; role: Role; reason: string }) => {
    const user = fx.usersById.get(input.userId);
    if (!user) return Promise.reject(new Error('mock: no such user'));
    const override: RoleOverrideDto = {
      id: `override-${nextId++}`,
      userId: input.userId,
      role: input.role,
      reason: input.reason,
      expiresAt: null,
      user: { id: user.id, displayName: user.displayName, samAccountName: user.samAccountName },
    };
    roleOverrides.push(override);
    return delay(structuredClone(override));
  },

  revokeRoleOverride: (userId: string, role: Role) => {
    const index = roleOverrides.findIndex((o) => o.userId === userId && o.role === role);
    if (index !== -1) roleOverrides.splice(index, 1);
    return delay(undefined);
  },

  getUnmappedDepartments: () =>
    // Two review-queue rows, so the screen shows what the real sync surfaces:
    // the misspellings the shared department map exists to fold away.
    delay([
      { departmentRaw: 'Bussiness & Support', userCount: 3 },
      { departmentRaw: 'Infrastructure & Devops', userCount: 1 },
    ]),

  triggerPeriodRollover: () => delay({ jobId: 'mock-rollover' }),

  triggerDirectorySync: () => delay(undefined, 400),

  getAdminTags: () => delay(structuredClone(adminTags)),

  createAdminTag: (input: CreateTagInput) => {
    if (adminTags.some((t) => t.slug === input.slug)) {
      return Promise.reject(new Error(`A label with the slug "${input.slug}" already exists`));
    }
    const tag: AdminTagDto = {
      id: `tag-${nextId++}`,
      slug: input.slug,
      label: input.label,
      description: input.description ?? null,
      icon: input.icon,
      color: input.color,
      multiplierBps: input.multiplierBps,
      suggestedAmount: input.suggestedAmount ?? null,
      isActive: input.isActive ?? true,
      sortOrder: input.sortOrder ?? adminTags.length,
      _count: { recognitions: 0 },
    };
    adminTags.push(tag);
    return delay(structuredClone(tag));
  },

  createAdminReward: (input: CreateRewardInput) => {
    if (adminRewards.some((r) => r.slug === input.slug)) {
      return Promise.reject(new Error(`A reward with the slug "${input.slug}" already exists`));
    }
    /**
     * The same coherence rule the database enforces, applied here so the admin
     * gets a sentence rather than a constraint violation: an instant voucher
     * cannot require approval, because the approval would arrive after the
     * customer has already walked off with the coffee.
     */
    if (input.fulfillmentType === 'INSTANT_VOUCHER' && input.requiresApproval) {
      return Promise.reject(
        new Error('An instant voucher cannot also require approval — pick one'),
      );
    }
    const reward: AdminRewardDto = {
      id: `reward-${nextId++}`,
      slug: input.slug,
      title: input.title,
      description: input.description,
      imageUrl: input.imageUrl ?? null,
      cost: input.cost,
      category: input.category,
      stock: input.stock ?? null,
      lowStockAt: null,
      isActive: input.isActive ?? true,
      requiresApproval: input.requiresApproval,
      fulfillmentType: input.fulfillmentType,
      dailyLimitPerUser: input.dailyLimitPerUser ?? null,
      voucherTtlMinutes: input.voucherTtlMinutes ?? null,
      etaDays: input.etaDays ?? null,
      sortOrder: input.sortOrder ?? adminRewards.length,
      vendorId: input.vendorId ?? null,
      visibleToDepartmentIds: [],
      vendor: null,
      _count: { redemptions: 0 },
    };
    adminRewards.push(reward);
    return delay(structuredClone(reward));
  },

  createAdminVendor: (input: CreateVendorInput) => {
    if (adminVendors.some((v) => v.slug === input.slug)) {
      return Promise.reject(new Error(`A supplier with the slug "${input.slug}" already exists`));
    }
    const vendor: AdminVendorDto = {
      id: `vendor-${nextId++}`,
      slug: input.slug,
      name: input.name,
      description: input.description ?? null,
      logoUrl: null,
      contactEmail: input.contactEmail ?? null,
      contactPhone: input.contactPhone ?? null,
      isActive: input.isActive ?? true,
      sortOrder: input.sortOrder ?? adminVendors.length,
      defaultFulfillmentType: input.defaultFulfillmentType ?? null,
      defaultRequiresApproval: input.defaultRequiresApproval ?? null,
      defaultVoucherTtlMinutes: input.defaultVoucherTtlMinutes ?? null,
      _count: { rewards: 0 },
      // A new supplier has earned nothing and has no account on file yet, which
      // is exactly why the payout screen refuses it until an admin adds one.
      coinBalance: 0,
      heldBalance: 0,
      bankAccountHolder: null,
      bankIban: null,
      bankName: null,
      operators: [],
    };
    adminVendors.push(vendor);
    return delay(structuredClone(vendor));
  },

  getAdminSurveys: () => delay(structuredClone(adminSurveys)),

  createSurvey: (input: CreateSurveyInput) => {
    if (new Date(input.closesAt) <= new Date(input.opensAt)) {
      return Promise.reject(new Error('A survey must close after it opens'));
    }
    const survey: AdminSurveyDto = {
      id: `survey-${nextId++}`,
      slug: input.slug,
      title: input.title,
      description: input.description,
      // Created as a DRAFT, always. A pulse question that goes live the instant
      // it is saved gives nobody a chance to re-read the wording, and a badly
      // worded question cannot be un-asked.
      status: 'DRAFT',
      cadence: input.cadence,
      opensAt: input.opensAt,
      closesAt: input.closesAt,
      minResponsesToReveal: input.minResponsesToReveal,
      responseCount: 0,
      questions: input.questions.map((q, i) => ({
        id: `question-${nextId++}-${i}`,
        kind: q.kind,
        prompt: q.prompt,
        options: q.options ?? null,
        required: q.required ?? true,
        sortOrder: q.sortOrder ?? i,
      })),
    };
    adminSurveys.push(survey);
    return delay(structuredClone(survey));
  },

  updateSurvey: (id: string, input: CreateSurveyInput) => {
    const survey = adminSurveys.find((s) => s.id === id);
    if (!survey) return Promise.reject(new Error(`mock: no survey ${id}`));
    if (survey.status === 'SCORED') {
      return Promise.reject(new Error('A scored survey is final and cannot be edited'));
    }
    // The same line the API draws: once answered, the words and the closing date.
    const answered = survey.responseCount > 0;
    if (answered && input.questions.length !== survey.questions.length) {
      return Promise.reject(
        new Error('People have already answered this survey, so the number of questions can no longer change'),
      );
    }
    Object.assign(survey, {
      title: input.title,
      description: input.description,
      cadence: input.cadence,
      closesAt: input.closesAt,
      ...(answered
        ? {}
        : { slug: input.slug, opensAt: input.opensAt, minResponsesToReveal: input.minResponsesToReveal }),
      questions: answered
        ? survey.questions.map((q, i) => ({ ...q, prompt: input.questions[i]?.prompt ?? q.prompt }))
        : input.questions.map((q, i) => ({
            id: q.id ?? `question-${nextId++}-${i}`,
            kind: q.kind,
            prompt: q.prompt,
            options: q.options ?? null,
            required: q.required ?? true,
            sortOrder: i,
          })),
    });
    return delay(structuredClone(survey));
  },

  scoreSurvey: (id: string) => {
    const survey = adminSurveys.find((s) => s.id === id);
    if (!survey) return Promise.reject(new Error(`mock: no survey ${id}`));
    if (survey.status !== 'CLOSED') {
      return Promise.reject(new Error('Only a closed survey can be scored'));
    }
    survey.status = 'SCORED';
    return delay(structuredClone(survey));
  },

  setSurveyStatus: (id: string, status: SurveyStatus) => {
    const survey = adminSurveys.find((s) => s.id === id);
    if (!survey) return Promise.reject(new Error(`mock: no survey ${id}`));
    survey.status = status;

    // Opening one publishes it to the employee surveys screen; closing it
    // withdraws it. The two lists are the same data seen from two seats.
    const openIndex = surveys.findIndex((s) => s.id === id);
    if (status === 'OPEN' && openIndex === -1) {
      surveys.push({
        id: survey.id,
        slug: survey.slug,
        title: survey.title,
        description: survey.description,
        closesAt: survey.closesAt,
        hasResponded: false,
        minResponsesToReveal: survey.minResponsesToReveal,
        responseCount: survey.responseCount,
        questions: structuredClone(survey.questions),
      });
    } else if (status !== 'OPEN' && openIndex !== -1) {
      surveys.splice(openIndex, 1);
    }

    return delay(structuredClone(survey));
  },

  getSurveyResults: (id: string) => {
    const survey = adminSurveys.find((s) => s.id === id);
    if (!survey) return Promise.reject(new Error(`mock: no survey ${id}`));

    /**
     * Withholding is the default and revealing is what has to be earned.
     *
     * The shape is identical either way — same questions, same prompts — and
     * only the numbers are absent, so a screen that forgets to check `revealed`
     * renders empty rather than rendering a zero that looks like a finding.
     */
    const revealed = survey.responseCount >= survey.minResponsesToReveal;

    return delay({
      surveyId: survey.id,
      responses: survey.responseCount,
      required: survey.minResponsesToReveal,
      revealed,
      questions: survey.questions.map((q, qi) => ({
        questionId: q.id,
        kind: q.kind,
        prompt: q.prompt,
        meanBps: revealed && q.kind === 'SCALE' ? 320 + qi * 40 : null,
        distribution:
          revealed && q.kind === 'SCALE'
            ? [1, 2, 3, 4, 5].map((value) => ({
                value,
                count: Math.max(0, Math.round(survey.responseCount / 5) + (value === 4 ? 2 : 0)),
              }))
            : [],
        /*
         * Descending, like the API's `orderBy: { count: 'desc' }`, and the last
         * one deliberately has no `user`: somebody who has left still holds the
         * votes they were given, and the screen has to draw that row.
         */
        nominations:
          revealed && q.kind === 'PEER_NOMINATION'
            ? fx.users.slice(0, 4).map((person, i) => ({
                userId: person.id,
                user: i === 3 ? null : person,
                count: 6 - i,
              }))
            : [],
      })),
    });
  },

  createAllowanceRule: (input: CreateAllowanceRuleInput) => {
    if (input.departmentId === null && input.role === null) {
      return Promise.reject(
        new Error('A rule must name a department, a role, or both — otherwise it never matches'),
      );
    }
    const rule: AllowanceRuleDto = {
      id: `rule-${nextId++}`,
      departmentId: input.departmentId,
      role: input.role,
      amount: input.amount,
      isActive: input.isActive ?? true,
      updatedAt: new Date().toISOString(),
      department: input.departmentId
        ? { id: input.departmentId, name: departmentName(input.departmentId) }
        : null,
    };
    allowance.rules.push(rule);
    return delay(structuredClone(rule));
  },

  updateAllowanceRule: (id: string, input: UpdateAllowanceRuleInput) => {
    const rule = allowance.rules.find((r) => r.id === id);
    if (!rule) return Promise.reject(new Error(`mock: no allowance rule ${id}`));
    Object.assign(rule, input, { updatedAt: new Date().toISOString() });
    return delay(structuredClone(rule));
  },

  deleteAllowanceRule: (id: string) => {
    const index = allowance.rules.findIndex((r) => r.id === id);
    if (index === -1) return Promise.reject(new Error(`mock: no allowance rule ${id}`));
    allowance.rules.splice(index, 1);
    return delay(undefined);
  },

  updateAdminTag: (id: string, input: UpdateTagInput) => {
    const tag = adminTags.find((t) => t.id === id);
    if (!tag) return Promise.reject(new Error(`mock: no tag ${id}`));
    Object.assign(tag, input);
    return delay(structuredClone(tag));
  },

  retireAdminTag: (id: string) => {
    const tag = adminTags.find((t) => t.id === id);
    if (!tag) return Promise.reject(new Error(`mock: no tag ${id}`));
    if (adminTags.filter((t) => t.isActive).length <= 1 && tag.isActive) {
      return Promise.reject(
        new Error('At least one label must stay active — every recognition needs one'),
      );
    }
    tag.isActive = false;
    return delay(structuredClone(tag));
  },

  /**
   * Settlement.
   *
   * The hold is modelled properly rather than faked, for the same reason the
   * redemption hold is: a mock that lets a café request the same coins twice
   * teaches the developer that the server does too. Requests freeze their rate
   * here as well, so changing the rate in the admin screen visibly does NOT
   * re-price anything already in the queue.
   */
  getCounterWallet: () => {
    const vendor = operatorVendor();
    const config = payoutConfig();
    if (vendor === undefined) {
      return delay({
        vendor: null,
        coinBalance: 0,
        heldBalance: 0,
        valueToman: 0,
        ...config,
        bankIbanMasked: null,
        bankAccountHolder: null,
      } satisfies CounterWallet);
    }
    return delay({
      vendor: {
        id: vendor.id,
        name: vendor.name,
        logoUrl: vendor.logoUrl,
        bankName: vendor.bankName,
      },
      coinBalance: vendor.coinBalance,
      heldBalance: vendor.heldBalance,
      valueToman: coinsToToman(vendor.coinBalance, config.tomanPerKudo),
      ...config,
      bankIbanMasked: vendor.bankIban === null ? null : maskSheba(vendor.bankIban),
      bankAccountHolder: vendor.bankAccountHolder,
    } satisfies CounterWallet);
  },

  getCounterSales: () => {
    const vendor = operatorVendor();
    if (vendor === undefined) return delay([]);
    const rewardIds = new Set(fx.rewards.filter((r) => r.vendorId === vendor.id).map((r) => r.id));
    return delay(
      mockSales.filter((s) => rewardIds.has(s.rewardId)).map(({ rewardId: _rewardId, ...row }) => row),
    );
  },

  getCounterLedger: () => {
    const vendor = operatorVendor();
    return delay(
      vendor === undefined
        ? []
        : structuredClone(vendorLedger.filter((e) => e.vendorId === vendor.id)).map(
            ({ vendorId: _vendorId, ...row }) => row,
          ),
    );
  },

  getCounterPayouts: () => {
    const vendor = operatorVendor();
    return delay(vendor === undefined ? [] : payoutsOf(vendor.id));
  },

  requestPayout: (coins: number) => {
    const vendor = operatorVendor();
    if (vendor === undefined) {
      return Promise.reject(new Error('This account is not linked to a supplier.'));
    }
    const config = payoutConfig();
    const check = checkPayoutRequest({
      enabled: config.enabled,
      coins,
      available: vendor.coinBalance,
      minimumCoins: config.minimumCoins,
      hasBankDetails: vendor.bankIban !== null,
    });
    if (!check.ok) return Promise.reject(new Error(payoutRefusalMessage(check)));

    const id = `payout-${mockPayouts.length + 1}`;
    mockPayouts.unshift({
      id,
      vendorId: vendor.id,
      status: 'REQUESTED',
      coins,
      rateTomanPerKudo: config.tomanPerKudo,
      amountToman: coinsToToman(coins, config.tomanPerKudo),
      bankAccountHolder: vendor.bankAccountHolder,
      bankIban: vendor.bankIban,
      decisionNote: null,
      paymentReference: null,
      createdAt: new Date().toISOString(),
      decidedAt: null,
      paidAt: null,
      requestedBy: { displayName: me().displayName },
      decidedBy: null,
    });
    postVendorLedger(vendor, 'PAYOUT_HOLD', -coins, id);
    vendor.heldBalance += coins;
    return delay({ id });
  },

  cancelPayout: (id: string) => {
    const vendor = operatorVendor();
    const payout = mockPayouts.find((p) => p.id === id && p.vendorId === vendor?.id);
    if (payout?.status !== 'REQUESTED') {
      return Promise.reject(new Error(SETTLED));
    }
    releasePayout(payout, 'CANCELLED', null);
    return delay(undefined);
  },

  getAdminPayouts: (status?: PayoutStatus | 'OPEN') => {
    const rows = mockPayouts.filter((p) =>
      status === undefined
        ? true
        : status === 'OPEN'
          ? p.status === 'REQUESTED' || p.status === 'APPROVED'
          : p.status === status,
    );
    return delay(
      rows.map(({ vendorId, ...row }) => {
        const vendor = adminVendors.find((v) => v.id === vendorId);
        return {
          ...structuredClone(row),
          ...(vendor === undefined
            ? {}
            : { vendor: { id: vendor.id, name: vendor.name, bankName: vendor.bankName } }),
        };
      }),
    );
  },

  approvePayout: (id: string, note: string | null) => {
    const payout = mockPayouts.find((p) => p.id === id);
    if (payout?.status !== 'REQUESTED') return Promise.reject(new Error(SETTLED));
    payout.status = 'APPROVED';
    payout.decisionNote = note;
    payout.decidedAt = new Date().toISOString();
    payout.decidedBy = { displayName: me().displayName };
    return delay(undefined);
  },

  rejectPayout: (id: string, reason: string) => {
    const payout = mockPayouts.find((p) => p.id === id);
    if (!payout || (payout.status !== 'REQUESTED' && payout.status !== 'APPROVED')) {
      return Promise.reject(new Error(SETTLED));
    }
    releasePayout(payout, 'REJECTED', reason);
    return delay(undefined);
  },

  markPayoutPaid: (id: string, reference: string) => {
    const payout = mockPayouts.find((p) => p.id === id);
    // Only an APPROVED request can be paid — the same order the server enforces.
    if (payout?.status !== 'APPROVED') return Promise.reject(new Error(SETTLED));
    const vendor = adminVendors.find((v) => v.id === payout.vendorId);
    if (vendor === undefined) return Promise.reject(new Error('mock: vendor missing'));

    payout.status = 'PAID';
    payout.paidAt = new Date().toISOString();
    payout.paymentReference = reference;
    // Zero delta: the coins left at hold. This records the transition.
    postVendorLedger(vendor, 'PAYOUT', 0, payout.id);
    vendor.heldBalance -= payout.coins;
    return delay(undefined);
  },

  updateVendorBank: (vendorId: string, input: VendorBankInput) => {
    const vendor = adminVendors.find((v) => v.id === vendorId);
    if (!vendor) return Promise.reject(new Error(`mock: no vendor ${vendorId}`));
    if (input.bankIban !== null && !isValidSheba(input.bankIban)) {
      return Promise.reject(
        new Error('Not a valid Sheba number — the check digits do not match.'),
      );
    }
    vendor.bankAccountHolder = input.bankAccountHolder;
    vendor.bankIban = input.bankIban === null ? null : normaliseSheba(input.bankIban);
    vendor.bankName = input.bankName;
    return delay(undefined);
  },

  assignVendorOperator: (vendorId: string, userId: string) => {
    const vendor = adminVendors.find((v) => v.id === vendorId);
    if (!vendor) return Promise.reject(new Error(`mock: no vendor ${vendorId}`));
    if (!vendor.operators.some((o) => o.user.id === userId)) {
      const user = fx.users.find((u) => u.id === userId);
      vendor.operators.push({
        id: `vendor-operator-${vendor.operators.length + 1}`,
        user: {
          id: userId,
          displayName: user?.displayName ?? 'Unknown',
          samAccountName: user?.samAccountName ?? 'unknown',
        },
      });
    }
    return delay(undefined);
  },

  removeVendorOperator: (vendorId: string, userId: string) => {
    const vendor = adminVendors.find((v) => v.id === vendorId);
    if (!vendor) return Promise.reject(new Error(`mock: no vendor ${vendorId}`));
    vendor.operators = vendor.operators.filter((o) => o.user.id !== userId);
    return delay(undefined);
  },

  /* ── Personnel ───────────────────────────────────────────────────────────
   *
   * Backed by the same in-memory rows as the rest of the mock, and it keeps the
   * property the real endpoint is built around: the DIRECTORY fields never
   * change, only the overrides beside them. Demoing "HR corrects a department
   * and the nightly sync does not undo it" is the whole point of the screen.
   */
  listPersonnel: ({ q, status, department }: PersonnelQuery) => {
    const term = (q ?? '').trim().toLowerCase();
    const items = mockPersonnel.filter((p) => {
      const matchesTerm =
        term === '' ||
        p.displayName.toLowerCase().includes(term) ||
        p.samAccountName.toLowerCase().includes(term);

      // Mirrors the server: active is the default, and suspended is not active.
      const matchesStatus =
        status === 'all'
          ? true
          : status === 'inactive'
            ? !p.isActive || p.suspendedAt !== null
            : p.isActive && p.suspendedAt === null;

      const matchesDepartment =
        department === undefined || department === ''
          ? true
          : department === 'none'
            ? p.department === null
            : p.department?.id === department;

      return matchesTerm && matchesStatus && matchesDepartment;
    });
    return delay({ items, nextCursor: null });
  },

  setPersonDepartment: (id: string, departmentId: string | null) => {
    const person = mockPersonnel.find((p) => p.id === id);
    if (!person) return Promise.reject(new Error(`mock: no person ${id}`));
    person.department =
      departmentId === null
        ? person.departmentDirectory
        : (mockDepartments.find((d) => d.id === departmentId) ?? person.department);
    person.departmentIsOverridden = departmentId !== null;
    return delay(person);
  },

  setPersonTeam: (id: string, team: string | null) => {
    const person = mockPersonnel.find((p) => p.id === id);
    if (!person) return Promise.reject(new Error(`mock: no person ${id}`));
    person.team = team === null || team.trim() === '' ? null : team.trim();
    return delay(person);
  },

  listTeams: () =>
    delay([...new Set(mockPersonnel.flatMap((p) => (p.team === null ? [] : [p.team])))].sort()),

  setPersonRoles: (id: string, roles: Role[]) => {
    const person = mockPersonnel.find((p) => p.id === id);
    if (!person) return Promise.reject(new Error(`mock: no person ${id}`));
    person.grantedRoles = roles.filter((r) => r !== 'EMPLOYEE');
    person.roles = ['EMPLOYEE', ...person.grantedRoles];
    return delay(person);
  },

  setPersonDates: (id: string, dates: { birthday?: string | null; joinedAt?: string | null }) => {
    const person = mockPersonnel.find((p) => p.id === id);
    if (!person) return Promise.reject(new Error(`mock: no person ${id}`));
    if (dates.birthday !== undefined) {
      person.birthday = dates.birthday ?? person.birthdayDirectory;
      person.birthdayIsOverridden = dates.birthday !== null;
    }
    if (dates.joinedAt !== undefined) {
      person.joinedAt = dates.joinedAt ?? person.joinedAtDirectory;
      person.joinedAtIsOverridden = dates.joinedAt !== null;
    }
    return delay(person);
  },
};

const mockDepartments: DepartmentRef[] = [
  { id: 'dept-eng', slug: 'engineering', name: { en: 'Engineering', fa: 'مهندسی' } },
  { id: 'dept-hr', slug: 'human-resources', name: { en: 'Human Resources', fa: 'منابع انسانی' } },
  { id: 'dept-fin', slug: 'finance', name: { en: 'Finance', fa: 'مالی' } },
];

const mockPersonnel: PersonnelRow[] = fx.users.slice(0, 24).map((person, index) => {
  const directory = mockDepartments[index % mockDepartments.length] ?? null;
  return {
    id: person.id,
    samAccountName: person.samAccountName,
    displayName: person.displayName,
    employeeId: `2${String(1000 + index)}`,
    employmentStatus: index % 7 === 0 ? 'Inactive' : 'Active',
    email: `${person.samAccountName}@example.invalid`,
    title: person.title,
    avatarUrl: person.avatarUrl,
    hasDirectoryPhoto: false,
    isActive: true,
    suspendedAt: null,
    lastSyncedAt: '2026-08-30T02:00:00.000Z',
    department: directory,
    departmentDirectory: directory,
    departmentIsOverridden: false,
    departmentRaw: directory?.name.en ?? null,
    team: index % 4 === 0 ? 'B2B-Squad' : index % 4 === 1 ? 'Core-Squad' : null,
    birthday: index % 3 === 0 ? '1994-06-02' : null,
    birthdayDirectory: index % 3 === 0 ? '1994-06-02' : null,
    birthdayIsOverridden: false,
    joinedAt: '2024-03-01T00:00:00.000Z',
    joinedAtDirectory: '2024-03-01T00:00:00.000Z',
    joinedAtIsOverridden: false,
    roles: ['EMPLOYEE'],
    grantedRoles: [],
  };
});
