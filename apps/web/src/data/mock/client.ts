import { applyPairCap, ANTI_TRADING_DEFAULTS } from '@kudora/shared';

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
  Celebrant,
  CelebrationsBundle,
  CreateRecognitionInput,
  FeedQuery,
  SettingDto,
  SettingsBundle,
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
  TagDto,
  UserSummary,
  VendorDto,
} from '../types';
import * as fx from './fixtures';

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
  if (r.receiver.id !== fx.CURRENT_USER_ID) continue;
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
const MOCK_SETTINGS: ReadonlyArray<Omit<SettingDto, 'value' | 'isDefault' | 'updatedBy' | 'updatedAt'>> = [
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
      updatedBy: savedKeys.has(d.key) ? fx.CURRENT_USER_ID : null,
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
          id: r.vendorId as string,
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
    r.sender.id === fx.CURRENT_USER_ID ||
    r.receiver.id === fx.CURRENT_USER_ID
  );
}

function matchesScope(r: RecognitionDto, query: FeedQuery): boolean {
  const me = fx.currentUser;
  switch (query.scope) {
    case 'company':
      return true;
    case 'mentions':
      return r.sender.id === me.id || r.receiver.id === me.id;
    case 'team':
    case 'department': {
      const slug = me.department?.slug;
      if (!slug) return false;
      return r.sender.department?.slug === slug || r.receiver.department?.slug === slug;
    }
  }
}

export const mockClient: KudoraApi = {
  getMe(): Promise<MeBundle> {
    return delay({
      ...fx.meBundle,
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
        sender: fx.currentUser,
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
    return delay(fx.tags);
  },

  searchUsers(query: string): Promise<UserSummary[]> {
    const q = query.trim().toLowerCase();
    const pool = fx.users.filter((u) => u.id !== fx.CURRENT_USER_ID);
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
      if (r.sender.id !== fx.CURRENT_USER_ID) continue;
      if (!seen.has(r.receiver.id)) seen.set(r.receiver.id, r.receiver);
    }
    for (const u of fx.users) {
      if (seen.size >= 6) break;
      if (u.id !== fx.CURRENT_USER_ID) seen.set(u.id, u);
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
    return delay(fx.rewards);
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
        r.sender.id === fx.CURRENT_USER_ID ||
        r.receiver.id === fx.CURRENT_USER_ID,
    );

    const counts = new Map<string, number>();
    for (const r of received) for (const t of r.tags) counts.set(t.slug, (counts.get(t.slug) ?? 0) + 1);

    const joinedAt = fx.currentUser.joinedAt;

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
        birthday: userId === fx.CURRENT_USER_ID ? '1992-05-12' : null,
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
      streak: userId === fx.CURRENT_USER_ID ? { current: 4, longest: 7 } : null,
      badges: userId === fx.CURRENT_USER_ID ? fx.badges : [],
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

  getVendors: () => delay(structuredClone(fx.vendors)),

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
            code: `MOCK${String(nextId).padStart(4, '0')}`,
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
            id: fx.currentUser.id,
            displayName: fx.currentUser.displayName,
            samAccountName: fx.currentUser.samAccountName,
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

  getAdminTags: () => delay(structuredClone(adminTags)),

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
