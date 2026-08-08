import type { I18nText } from '@kudora/shared';

/**
 * Wire types.
 *
 * These mirror `apps/api/prisma/schema.prisma` field for field, with exactly
 * two systematic transformations:
 *
 *   1. every `DateTime` is an ISO-8601 string, because that is what JSON gives
 *      us and parsing at the edge is the data layer's job, not a component's;
 *   2. relations that the feed needs are inlined as nested summaries rather
 *      than ids, because a feed card that has to resolve four ids through a
 *      store is a feed card that flickers.
 *
 * Nothing here invents a field the schema does not have. Where the shape of a
 * *response envelope* had to be chosen (pagination, the `/me` bundle), it is
 * marked as such — those are the only places the backend can contradict this
 * file, and they are all in one place on purpose.
 */

/* ── Enums (mirrors of the Prisma enums) ─────────────────────────────────── */

export type Role = 'EMPLOYEE' | 'TEAM_LEAD' | 'CAFE_OPERATOR' | 'HR_ADMIN' | 'SUPER_ADMIN';
export type WalletKind = 'GIVING' | 'EARNED';
export type Visibility = 'PUBLIC' | 'PRIVATE';
export type PeriodStatus = 'SCHEDULED' | 'OPEN' | 'CLOSED';
export type BadgeTier = 'BRONZE' | 'SILVER' | 'GOLD' | 'LEGEND';

export type LedgerType =
  | 'MONTHLY_GRANT'
  | 'SEND'
  | 'RECEIVE'
  | 'BONUS'
  | 'PAIR_CAP_FORFEIT'
  | 'REDEEM_HOLD'
  | 'REDEEM'
  | 'REFUND'
  | 'ADMIN_ADJUST'
  | 'EXPIRY';

export type RewardCategory =
  | 'PHYSICAL'
  | 'EXPERIENCE'
  | 'MONETARY'
  | 'CHARITY'
  | 'CAFE'
  | 'CUSTOM';

export type FulfillmentType =
  | 'MANUAL'
  | 'DIGITAL_CODE'
  | 'EXTERNAL'
  | 'PAYROLL'
  | 'INSTANT_VOUCHER';

export type NotificationType =
  | 'RECOGNITION_RECEIVED'
  | 'RECOGNITION_REACTED'
  | 'RECOGNITION_COMMENTED'
  | 'BADGE_AWARDED'
  | 'REDEMPTION_STATUS'
  | 'ALLOWANCE_GRANTED'
  | 'ALLOWANCE_EXPIRING'
  | 'WISHLIST_AFFORDABLE'
  | 'NOMINATION_STATUS'
  | 'ANNIVERSARY'
  | 'DIGEST';

/* ── Identity ────────────────────────────────────────────────────────────── */

export interface DepartmentSummary {
  id: string;
  slug: string;
  name: I18nText;
}

/**
 * The subset of `User` a feed card, an avatar or a mention needs.
 *
 * `avatarUrl` and `hasDirectoryPhoto` are both here and both nullable/false for
 * ~89% of the directory. That is not an edge case to handle later: the initials
 * avatar is the normal rendering.
 */
export interface UserSummary {
  id: string;
  samAccountName: string;
  displayName: string;
  avatarUrl: string | null;
  hasDirectoryPhoto: boolean;
  title: string | null;
  department: DepartmentSummary | null;
}

export interface UserDetail extends UserSummary {
  email: string | null;
  roles: Role[];
  managerId: string | null;
  joinedAt: string;
  birthday: string | null;
  locale: string;
  timezone: string;
  hideFromLeaderboard: boolean;
  isActive: boolean;
}

/* ── Money ───────────────────────────────────────────────────────────────── */

export interface WalletDto {
  id: string;
  userId: string;
  periodId: string;
  /** Expires at period close. Rendered as marigold COINS, always. */
  givingBalance: number;
  /** Never expires. Rendered as a jade BAR, always. */
  earnedBalance: number;
  /**
   * DISPLAY ONLY — the sum of currently-open redemption holds.
   *
   * DO NOT SUBTRACT THIS TO WORK OUT WHAT SOMEBODY CAN AFFORD. A hold is posted to
   * the ledger as a REDEEM_HOLD that debits `earnedBalance` directly, so the coins
   * have already left by the time this number is non-zero. Subtracting it again
   * charges the same voucher twice and under-reports the balance.
   *
   *     spendable === earnedBalance
   *
   * This field exists so a profile can say "45ᵏ is tied up in an open voucher",
   * which is a different sentence from "you have 45ᵏ less".
   */
  heldBalance: number;
  lifetimeGiven: number;
  lifetimeEarned: number;
  updatedAt: string;
}

export interface AllowancePeriodDto {
  id: string;
  month: number;
  year: number;
  defaultAmount: number;
  timezone: string;
  rollover: boolean;
  opensAt: string;
  closesAt: string;
  status: PeriodStatus;
}

export interface LedgerEntryDto {
  id: string;
  userId: string;
  wallet: WalletKind;
  type: LedgerType;
  delta: number;
  balanceAfter: number;
  refType: string | null;
  refId: string | null;
  reason: string | null;
  createdAt: string;
}

/* ── Recognition ─────────────────────────────────────────────────────────── */

export interface TagDto {
  id: string;
  slug: string;
  label: I18nText;
  description: I18nText | null;
  icon: string;
  color: string;
  multiplierBps: number;
  isActive: boolean;
  sortOrder: number;
}

/**
 * Aggregated per emoji rather than one row per Reaction: the feed renders
 * "🎉12", never twelve rows, and shipping twelve rows to render one chip is the
 * kind of thing that makes an infinite feed feel slow.
 */
export interface ReactionSummary {
  emoji: string;
  count: number;
  /** Drives the optimistic toggle. */
  mine: boolean;
}

export interface RecognitionDto {
  id: string;
  batchId: string | null;
  sender: UserSummary;
  receiver: UserSummary;
  /** Face value charged to the sender's GIVING wallet. */
  amount: number;
  /** Tag-multiplier top-up, funded by the company pool. */
  bonusAmount: number;
  multiplierBps: number;
  message: string;
  visibility: Visibility;
  origin: string;
  editedAt: string | null;
  editCount: number;
  /**
   * Anti-trading: the portion that became spendable for the receiver. Lower
   * than face value once the per-colleague season cap is reached. The feed
   * still shows the full amount — only the wallet is limited.
   */
  spendableAmount: number;
  forfeitedAmount: number;
  reactionCount: number;
  commentCount: number;
  createdAt: string;
  tags: TagDto[];
  reactions: ReactionSummary[];
}

export interface CommentDto {
  id: string;
  recognitionId: string;
  user: UserSummary;
  body: string;
  createdAt: string;
}

/* ── Rewards ─────────────────────────────────────────────────────────────── */

export interface RewardDto {
  id: string;
  slug: string;
  title: I18nText;
  description: I18nText;
  imageUrl: string | null;
  cost: number;
  category: RewardCategory;
  stock: number | null;
  isActive: boolean;
  requiresApproval: boolean;
  fulfillmentType: FulfillmentType;
  dailyLimitPerUser: number | null;
  voucherTtlMinutes: number | null;
  etaDays: number | null;
  sortOrder: number;
  /** Null when nobody has attributed it to a supplier yet. */
  vendorId: string | null;
}

/* ── Profiles (features 2 and 10) ────────────────────────────────────────── */

/**
 * A profile, as the viewer is allowed to see it.
 *
 * Note the deliberate asymmetry, which the UI must not "fix": `recognitions` is
 * FILTERED by visibility, while `earned`, `given`, `milestones` and `tagMix` are NOT.
 * A private thank-you is real money — excluding it from a total would make this page
 * disagree with the wallet it describes.
 */
export interface ProfileBundle {
  user: {
    id: string;
    samAccountName: string;
    displayName: string;
    title: string | null;
    avatarUrl: string | null;
    hasDirectoryPhoto: boolean;
    department: { id: string; slug: string; name: I18nText } | null;
    manager: { id: string; displayName: string } | null;
    isActive: boolean;
    joinedAt: string;
    /** Null when they opted out and you are not them. */
    birthday: string | null;
  };
  milestones: {
    yearsOfService: number;
    recognitionsReceived: number;
    recognitionsGiven: number;
    /** How many DIFFERENT colleagues have thanked them. */
    distinctColleagues: number;
  };
  earned: number;
  given: number;
  streak: { current: number; longest: number } | null;
  badges: UserBadgeDto[];
  recognitions: RecognitionDto[];
  tagMix: Record<string, number>;
}

export interface AvatarUploadResult {
  avatarUrl: string;
  width: number;
  height: number;
  byteSize: number;
  /** Metadata discarded — usually where the GPS coordinates were. */
  strippedBytes: number;
}

/* ── Redemptions (feature 6) ─────────────────────────────────────────────── */

export type RedemptionStatus = 'REQUESTED' | 'APPROVED' | 'FULFILLED' | 'REJECTED' | 'CANCELLED';

export interface MyRedemptionDto {
  id: string;
  cost: number;
  status: RedemptionStatus;
  notes: string | null;
  decisionNote: string | null;
  createdAt: string;
  reward: { id: string; slug: string; title: I18nText; category: RewardCategory };
  voucher: { code: string; expiresAt: string; redeemedAt: string | null } | null;
}

export interface QueuedRedemptionDto {
  id: string;
  cost: number;
  status: RedemptionStatus;
  notes: string | null;
  decisionNote: string | null;
  createdAt: string;
  user: { id: string; displayName: string; samAccountName: string };
  reward: { id: string; slug: string; title: I18nText; cost: number };
  approver: { id: string; displayName: string } | null;
}

export interface RequestRedemptionResult {
  redemptionId: string;
  status: RedemptionStatus;
  cost: number;
  /** Present only for an instant voucher — the code to show at the counter. */
  voucher: { code: string; expiresAt: string } | null;
  remainingBalance: number;
}

export interface BulkDecisionResult {
  applied: number;
  results: Array<{ id: string; ok: boolean; reason?: string }>;
}

/* ── Rewards admin (feature 5) ───────────────────────────────────────────── */

/**
 * A reward as the catalogue admin sees one.
 *
 * Two fields here are absent from the storefront shape on purpose:
 * `visibleToDepartmentIds` tells a reader which teams get perks they do not, and
 * `lowStockAt` is an operational threshold. Neither belongs on a page every employee
 * loads.
 */
export interface AdminRewardDto extends RewardDto {
  lowStockAt: number | null;
  visibleToDepartmentIds: string[];
  vendor: { id: string; slug: string; name: I18nText; isActive: boolean } | null;
  _count: { redemptions: number };
}

export interface UpdateRewardInput {
  title?: I18nText;
  description?: I18nText;
  cost?: number;
  isActive?: boolean;
  requiresApproval?: boolean;
  dailyLimitPerUser?: number | null;
  voucherTtlMinutes?: number | null;
  lowStockAt?: number | null;
  etaDays?: number | null;
  sortOrder?: number;
  vendorId?: string | null;
}

/** A DELTA, never a value — see the note on the endpoint. */
export interface AdjustStockInput {
  delta: number;
  reason: string;
}

/* ── Vendors (feature 1) ─────────────────────────────────────────────────── */

/**
 * A supplier as the storefront sees one.
 *
 * Contact details are deliberately absent: this list is loaded by every employee on
 * every visit to the rewards page, and a supplier's phone number is not something a
 * shopper needs. The admin list is a different endpoint with a different shape.
 */
export interface VendorDto {
  id: string;
  slug: string;
  name: I18nText;
  description: I18nText | null;
  logoUrl: string | null;
  /** Active rewards only — the number the filter chip promises. */
  rewardCount: number;
}

export interface AdminVendorDto {
  id: string;
  slug: string;
  name: I18nText;
  description: I18nText | null;
  logoUrl: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  isActive: boolean;
  sortOrder: number;
  defaultFulfillmentType: FulfillmentType | null;
  defaultRequiresApproval: boolean | null;
  defaultVoucherTtlMinutes: number | null;
  _count: { rewards: number };
}

export interface UpdateVendorInput {
  name?: I18nText;
  description?: I18nText | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  isActive?: boolean;
  sortOrder?: number;
}

/* ── Notifications ───────────────────────────────────────────────────────── */

export interface NotificationDto {
  id: string;
  type: NotificationType;
  /** Shape varies by `type`; narrowed at the render site, never here. */
  payload: Record<string, unknown>;
  groupKey: string | null;
  readAt: string | null;
  createdAt: string;
}

/* ── Badges / leaderboard ────────────────────────────────────────────────── */

export interface UserBadgeDto {
  id: string;
  slug: string;
  title: I18nText;
  icon: string;
  tier: BadgeTier;
  awardedAt: string;
  progress: { current: number; target: number } | null;
}

export interface LeaderboardRow {
  rank: number;
  user: UserSummary;
  earned: number;
  given: number;
  /** tagSlug -> share of this person's recognitions, 0..1. Drives the tag mix bar. */
  tagMix: Record<string, number>;
  /** Rank movement since the previous snapshot. */
  delta: number;
}

/* ── Envelopes ───────────────────────────────────────────────────────────────
 * ASSUMPTION, not schema: the two shapes below describe transport, and Prisma
 * has nothing to say about them. If the API disagrees, these two types and the
 * http client change — no component does.
 * ────────────────────────────────────────────────────────────────────────── */

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/** Everything the shell needs on first paint, in one round trip. */
export interface MeBundle {
  user: UserDetail;
  wallet: WalletDto;
  period: AllowancePeriodDto;
  unreadNotifications: number;
  /** Effective, admin-editable; the UI must never read the constant instead. */
  settings: {
    minAmount: number;
    maxAmount: number;
    messageMinLength: number;
    messageMaxLength: number;
    minTags: number;
    maxTags: number;
    coinDenomination: number;
    pairSpendableCapPerSeason: number;
  };
}

/* ── Celebrations (feature 8) ────────────────────────────────────────────── */

/** Narrower than `UserSummary` on purpose: this is a list everyone can see. */
export interface Celebrant {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  title: string | null;
}

export interface CelebrationDay {
  /** A calendar date in COMPANY time, `YYYY-MM-DD` — not a UTC instant. */
  date: string;
  birthdays: Celebrant[];
  anniversaries: Array<{ user: Celebrant; years: number }>;
}

export interface CelebrationsBundle {
  /** The zone `date` was decided in. Formatting without it would drift by a day. */
  timezone: string;
  today: CelebrationDay;
  /** Days with nothing on them are already dropped by the server. */
  upcoming: CelebrationDay[];
}

/* ── Admin (feature 3) ───────────────────────────────────────────────────── */

/**
 * One editable business rule, exactly as the API's settings registry describes it.
 *
 * The UI renders this list rather than a hand-written form. That is deliberate: a
 * hand-written form is a second declaration of which settings exist, and it drifts
 * the moment the backend adds a key — silently, because a missing input looks like a
 * setting nobody needed. Here a new key appears on screen the day it is registered,
 * with its own label, help text and control.
 */
export type SettingKind = 'int' | 'boolean' | 'ratio' | 'json';

export interface SettingDto {
  key: string;
  group: string;
  kind: SettingKind;
  unit: string | null;
  /** Changing it changes how coins are created, moved or capped. Shown as a warning. */
  affectsMoney: boolean;
  label: I18nText;
  help: I18nText;
  value: unknown;
  /** No row exists yet: the product is running on the bootstrap value. */
  isDefault: boolean;
  defaultValue: unknown;
  updatedBy: string | null;
  updatedAt: string | null;
}

export interface SettingsBundle {
  groups: string[];
  settings: SettingDto[];
}

/** Which tier decided an allowance. Mirrors the API's `AllowanceTier`. */
export type AllowanceTier = 'USER' | 'ROLE_AND_DEPARTMENT' | 'ROLE' | 'DEPARTMENT' | 'DEFAULT';

export interface AllowanceRuleDto {
  id: string;
  departmentId: string | null;
  role: Role | null;
  amount: number;
  isActive: boolean;
  updatedAt: string;
  department: { id: string; name: I18nText } | null;
}

export interface AllowanceOverrideDto {
  id: string;
  userId: string;
  amount: number;
  reason: string;
  updatedAt: string;
  user: { id: string; displayName: string; samAccountName: string; isActive: boolean };
}

export interface AllowanceBundle {
  companyDefault: number;
  rules: AllowanceRuleDto[];
  overrides: AllowanceOverrideDto[];
}

/** The answer to "why does this person get 700?", from the server. */
export interface AllowancePreview {
  amount: number;
  tier: AllowanceTier;
  sourceId: string | null;
  reason: string | null;
  user: { id: string; displayName: string; departmentId: string | null; roles: Role[] };
}

/** A label as the admin screen sees it — includes retired ones and usage counts. */
export interface AdminTagDto extends TagDto {
  suggestedAmount: number | null;
  _count: { recognitions: number };
}

export interface UpdateTagInput {
  label?: I18nText;
  icon?: string;
  color?: string;
  multiplierBps?: number;
  suggestedAmount?: number | null;
  isActive?: boolean;
  sortOrder?: number;
}

/* ── Inputs ──────────────────────────────────────────────────────────────── */

export interface CreateRecognitionInput {
  receiverIds: string[];
  amount: number;
  message: string;
  tagIds: string[];
  visibility: Visibility;
}

export interface FeedQuery {
  scope: 'company' | 'team' | 'department' | 'mentions';
  tagSlugs?: string[];
  cursor?: string | null;
  limit?: number;
}
