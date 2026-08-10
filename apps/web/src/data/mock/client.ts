import { applyPairCap, ANTI_TRADING_DEFAULTS, type I18nText } from '@kudora/shared';

import type { KudoraApi } from '../client';
import type {
  AdjustStockInput,
  AdminRewardDto,
  AdminTagDto,
  BulkDecisionResult,
  AdminVendorDto,
  AllowanceBundle,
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
  RoleMappingDto,
  RoleOverrideDto,
  SurveyStatus,
  TagDto,
  UserSummary,
  VoucherLookup,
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
/** An object URL for an avatar uploaded this session, so the change is visible. */
let uploadedAvatarUrl: string | null = null;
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
];

/** Only keys an admin has actually saved are "not default" — same as the API. */
const savedKeys = new Set<string>();
const settingValues = new Map<string, unknown>(MOCK_SETTINGS.map((d) => [d.key, d.defaultValue]));

function settingsBundle(): SettingsBundle {
  return {
    groups: ['allowance', 'recognition', 'antiTrading'],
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
  if (session === null) return fx.currentUser;
  return { ...fx.userDetail(session.seed), roles: session.roles };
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
      user: { ...fx.userDetail(session.seed), roles: session.roles },
      accessToken: 'mock-access-token',
      csrfToken: 'mock-csrf-token',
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
      user: { ...fx.userDetail(session.seed), roles: session.roles },
      accessToken: 'mock-access-token',
      csrfToken: 'mock-csrf-token',
      impersonatedBy: null,
    });
  },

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
    const items = all.slice(start, start + limit);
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
    const pool = fx.users.filter((u) => u.id !== meId());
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

  getRecentRecipients(): Promise<UserSummary[]> {
    const seen = new Map<string, UserSummary>();
    for (const r of feed) {
      if (r.sender.id !== meId()) continue;
      if (!seen.has(r.receiver.id)) seen.set(r.receiver.id, r.receiver);
    }
    for (const u of fx.users) {
      if (seen.size >= 6) break;
      if (u.id !== meId()) seen.set(u.id, u);
    }
    return delay([...seen.values()].slice(0, 6), 120);
  },

  getNotifications(): Promise<NotificationDto[]> {
    return delay(notifications);
  },

  markNotificationsRead(): Promise<void> {
    const now = new Date().toISOString();
    notifications = notifications.map((n) => (n.readAt ? n : { ...n, readAt: now }));
    return delay(undefined, 80);
  },

  getLeaderboard(): Promise<LeaderboardRow[]> {
    return delay(fx.leaderboard);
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
        avatarUrl: uploadedAvatarUrl ?? user.avatarUrl,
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
  uploadAvatar: (file: Blob) => {
    if (file.size > 2 * 1024 * 1024) {
      return Promise.reject(
        new Error(`That image is ${Math.round(file.size / 1024)}KB. The limit is 2048KB.`),
      );
    }
    uploadedAvatarUrl = URL.createObjectURL(file);
    return delay({
      avatarUrl: uploadedAvatarUrl,
      width: 512,
      height: 512,
      byteSize: file.size,
      strippedBytes: 0,
    });
  },

  removeAvatar: () => {
    uploadedAvatarUrl = null;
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
        prompt: q.prompt,
        meanBps: revealed ? 320 + qi * 40 : null,
        distribution: revealed
          ? [1, 2, 3, 4, 5].map((value) => ({
              value,
              count: Math.max(0, Math.round(survey.responseCount / 5) + (value === 4 ? 2 : 0)),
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
};
