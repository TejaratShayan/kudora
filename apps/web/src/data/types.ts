import type { I18nText } from '@kudora/shared';
import type { NotificationTypeName } from '@kudora/shared';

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

/**
 * From the shared list, not spelled out again here.
 *
 * It used to be spelled out, and it was missing four of the fifteen the database
 * can produce — including BIRTHDAY, which celebrations raises for real.
 */
export type NotificationType = NotificationTypeName;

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
  /** Never expires. Rendered as a sky BAR, always. */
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
  /**
   * What this person was granted for the CURRENT period, summed from the ledger.
   *
   * Present only on the `/me` bundle, which is the one place that needs it: the
   * balances card shows "given this month" as `granted - givingBalance`, and it
   * used to derive `granted` from the period's DEFAULT amount. Anybody on a role
   * or department rule has a higher allowance than the default, so the figure
   * read zero for them permanently.
   */
  granted?: number;
  /**
   * Recognitions received this season, credited exactly as the LEADERBOARD
   * credits them.
   *
   * Not a wallet column and not spendable. It is here because `earnedBalance` —
   * the figure beside it — is a spendable balance that a celebration grant adds
   * to, a reward redemption takes from, and the rollover carries forward, so it
   * cannot equal a season total and never could. People compared the two anyway
   * and reported the gap as a bug, so the card shows both.
   *
   * Optional: a bundle from an older API has no such field, and the card omits
   * the line rather than rendering a zero that reads as "nobody thanked you".
   */
  earnedThisSeason?: number;
  /**
   * Rewards requested this JALALI year, rejected and withdrawn ones excluded.
   *
   * Server-computed because the client could not get it right: it summed the
   * latest fifty redemptions with no date bound, so "spent this year" was
   * all-time spending, truncated at fifty. Optional for the same reason as the
   * field above — an older API omits it, and the page hides the figure rather
   * than printing a wrong one.
   */
  spentThisYear?: number;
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
  results: { id: string; ok: boolean; reason?: string }[];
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

  /** Settlement. Present on the admin listing so one screen can configure it all. */
  coinBalance: number;
  heldBalance: number;
  bankAccountHolder: string | null;
  bankIban: string | null;
  bankName: string | null;
  operators: { id: string; user: { id: string; displayName: string; samAccountName: string } }[];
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
  /**
   * NULL until the first allowance grant. Not a defensive `| null` — a real
   * state the server reaches by design: `GET /me` reads the wallet and refuses
   * to create one, because wallets are born from the period grant or the first
   * coin movement, and inventing an empty row on a GET would put it in the
   * ledger's way.
   *
   * So it is null for a brand-new user, and for EVERYONE when no period has been
   * opened yet. Both are ordinary on a fresh deployment. This used to be typed
   * non-null, the server sent null anyway, and the shell crashed on first paint
   * with "Cannot read properties of null (reading 'givingBalance')" — a white
   * screen for every user at once. Read it with `?.` and treat absent as zero.
   */
  wallet: WalletDto | null;
  /** Null when no period is OPEN — nobody can give until an admin opens one. */
  period: AllowancePeriodDto | null;
  unreadNotifications: number;
  /**
   * Whether to open the "what's new" dialog. Decided by the SERVER, which knows
   * both the release it is serving and what this person has been shown — the
   * client would have to be told both and then get the comparison right.
   */
  showReleaseNotes?: boolean;
  /** The release those notes describe. */
  release?: string;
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
  anniversaries: { user: Celebrant; years: number }[];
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
  /** When an admin last cleared the send limits, if ever. Not an editable row. */
  limitsResetAt: string | null;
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

/* ── Moderation and Servatjoo mode ───────────────────────────────────────── */

/**
 * The two things an admin can forbid, plus the one thing they can switch on.
 *
 * Both lists are ADMIN-EDITABLE rather than hardcoded, for the same reason the
 * rest of this product is: the words that are unacceptable in one company are
 * ordinary in another, they change over time, and a list compiled by whoever
 * wrote the code is a list nobody in the company agreed to.
 */
export interface ModerationConfig {
  /**
   * Matched case-insensitively against whole words in a recognition message.
   *
   * Whole words, not substrings — a substring blocklist is how "class" becomes
   * unsendable because of a word inside it, and how somebody's surname becomes
   * unmentionable. The check runs client-side for a fast, kind error message and
   * must also run server-side, because a client-side check is a courtesy.
   */
  forbiddenWords: string[];
  /**
   * The playful Persian tone. English is unaffected — the overlay only exists
   * for `fa`, because it is a register change and English's informal register
   * is already what the product uses.
   */
  playfulPersian: boolean;
  /** Servatjoo mode: emoji you can throw at a colleague's profile. */
  servatjooEnabled: boolean;
  /** Emoji the admin has taken off the table. */
  forbiddenEmojis: string[];
}

/** One emoji somebody threw at you, waiting to rain the next time you look. */
export interface EmojiBurstDto {
  id: string;
  emoji: string;
  from: { id: string; displayName: string };
  createdAt: string;
}

/* ── Configuration writes ────────────────────────────────────────────────── */

/**
 * Everything an administrator can CREATE.
 *
 * These mirror the API's create contracts field for field, and each one carries
 * a `slug` that the matching update contract deliberately omits: a slug appears
 * in deep links, in saved filters and in the seed's upsert key, so renaming one
 * in place breaks all three silently. Choose it once, at creation, or make a new
 * thing.
 */
export interface CreateTagInput {
  slug: string;
  label: I18nText;
  description?: I18nText | null;
  icon: string;
  /** Stored for the API's sake. The UI derives colour from the slug — see `tag-tint.ts`. */
  color: string;
  multiplierBps: number;
  suggestedAmount?: number | null;
  isActive?: boolean;
  sortOrder?: number;
}

export interface CreateRewardInput {
  slug: string;
  title: I18nText;
  description: I18nText;
  cost: number;
  category: RewardCategory;
  fulfillmentType: FulfillmentType;
  requiresApproval: boolean;
  stock?: number | null;
  dailyLimitPerUser?: number | null;
  voucherTtlMinutes?: number | null;
  etaDays?: number | null;
  sortOrder?: number;
  vendorId?: string | null;
  isActive?: boolean;
  imageUrl?: string | null;
}

export interface CreateVendorInput {
  slug: string;
  name: I18nText;
  description?: I18nText | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  isActive?: boolean;
  sortOrder?: number;
  /** Pre-fills a new reward from this supplier. Null means "no opinion". */
  defaultFulfillmentType?: FulfillmentType | null;
  defaultRequiresApproval?: boolean | null;
  defaultVoucherTtlMinutes?: number | null;
}

/* ── Allowance tiers ─────────────────────────────────────────────────────── */

export interface CreateAllowanceRuleInput {
  /** A rule must name a department, a role, or both — otherwise it never matches. */
  departmentId: string | null;
  role: Role | null;
  amount: number;
  isActive?: boolean;
}

export interface UpdateAllowanceRuleInput {
  amount?: number;
  isActive?: boolean;
}

/* ── Surveys ─────────────────────────────────────────────────────────────── */

export type SurveyStatus = 'DRAFT' | 'OPEN' | 'CLOSED' | 'SCORED';
export type SurveyCadence = 'ONE_OFF' | 'MONTHLY' | 'QUARTERLY' | 'ANNUAL';

/** The admin's view: every survey, in every state, with a reply count. */
export interface AdminSurveyDto {
  id: string;
  slug: string;
  title: I18nText;
  description: I18nText;
  status: SurveyStatus;
  cadence: SurveyCadence;
  opensAt: string;
  closesAt: string;
  minResponsesToReveal: number;
  responseCount: number;
  questions: SurveyQuestionDto[];
}

export interface CreateSurveyQuestionInput {
  /**
   * On an edit only: which existing question this is. Once people have
   * answered, the server matches reworded questions to their answers by it.
   */
  id?: string;
  kind: SurveyQuestionType;
  prompt: I18nText;
  options?: Record<string, unknown> | null;
  required?: boolean;
  sortOrder?: number;
}

export interface CreateSurveyInput {
  slug: string;
  title: I18nText;
  description: I18nText;
  cadence: SurveyCadence;
  opensAt: string;
  closesAt: string;
  /**
   * The k-anonymity floor for THIS survey, snapshotted at creation. Minimum 2 —
   * a floor of 1 is a single person's answer wearing a percentage.
   */
  minResponsesToReveal: number;
  questions: CreateSurveyQuestionInput[];
}

/**
 * Aggregated answers, or a stated refusal to show them.
 *
 * `revealed: false` is the DEFAULT and the safe branch: the API withholds unless
 * the floor is met, and this type is shaped so that a caller who forgets to
 * check gets no numbers at all rather than a zero that looks like data.
 */
export interface SurveyResults {
  surveyId: string;
  responses: number;
  required: number;
  revealed: boolean;
  questions: {
    questionId: string;
    kind: SurveyQuestionType;
    prompt: I18nText;
    /** Mean in basis points of the scale (420 = 4.20 of 5). Null when withheld. */
    meanBps: number | null;
    /** Count per scale point, 1..5. Empty when withheld. */
    distribution: { value: number; count: number }[];
    /**
     * PEER_NOMINATION only: who was named, most votes first.
     *
     * `user` is null for somebody who has since left. The count is kept anyway —
     * the aggregate is a historical fact, and dropping the row would quietly
     * change a total that people counted.
     */
    nominations: { userId: string; user: SurveyNominee | null; count: number }[];
  }[];
}

/* ── Surveys ─────────────────────────────────────────────────────────────── */

/**
 * The five kinds the API's enum defines, spelled as the API spells them.
 *
 * This list used to read `'SCALE' | 'CHOICE' | 'TEXT'` — a shape no server ever
 * sent, because the enum has always had `SINGLE_CHOICE`, `MULTI_CHOICE` and
 * `PEER_NOMINATION`. A narrower type does not make a wider value stop arriving;
 * it only stops the compiler from mentioning it.
 */
export type SurveyQuestionType =
  | 'SCALE'
  | 'SINGLE_CHOICE'
  | 'MULTI_CHOICE'
  | 'TEXT'
  | 'PEER_NOMINATION';

/** A nominee, resolved by the API — null once the account is gone. See `SurveyResults`. */
export interface SurveyNominee {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  samAccountName: string;
}

export interface SurveyQuestionDto {
  id: string;
  kind: SurveyQuestionType;
  prompt: I18nText;
  /** SCALE: `{ min, max, minLabel, maxLabel }`. CHOICE: a list of options. */
  options: Record<string, unknown> | null;
  required: boolean;
  sortOrder: number;
}

export interface SurveyDto {
  id: string;
  slug: string;
  title: I18nText;
  description: I18nText | null;
  closesAt: string;
  /**
   * Computed as a COUNT on the server, never by returning the person's own
   * response — the API is explicit that no endpoint anywhere returns who said
   * what, and "have I answered" would be the first crack in that.
   */
  hasResponded: boolean;
  /**
   * Snapshotted when the survey was created, so tightening the company default
   * later cannot retroactively reveal a survey that was promised a higher floor.
   */
  minResponsesToReveal: number;
  /**
   * How many people have replied so far, for the "results withheld" progress
   * bar. NULLABLE, and the screen degrades to prose without it: the open-surveys
   * endpoint does not return it today, so this is the one field on this screen
   * the mock supplies and the live API does not yet.
   */
  responseCount: number | null;
  questions: SurveyQuestionDto[];
}

/* ── Café counter ────────────────────────────────────────────────────────── */

/**
 * What a café operator is allowed to see about a voucher, and nothing more.
 *
 * There is no balance here, no user id, no department and no history — the
 * counter runs on a shared device that anybody can walk up to, so this type is
 * where "no balances, no personal details" stops being a UI promise and becomes
 * a shape. A field added here is a field a stranger can read over a shoulder.
 */
export interface VoucherLookup {
  code: string;
  /** The item, localised, so the operator can hand over the right thing. */
  item: I18nText;
  /** Display name only — enough to call out, not enough to look anyone up. */
  customerName: string;
  expiresAt: string;
  status: 'VALID' | 'EXPIRED' | 'ALREADY_REDEEMED' | 'UNKNOWN';
}

/**
 * One answer, in the shape the API actually accepts.
 *
 * It previously read `{ scale, choice, text }`, which the submit endpoint has
 * never taken: its schema is `.strict()`, so every answer sent under those names
 * was rejected as an unknown key and no survey on this screen could be answered
 * at all. The names here are the wire's names for that reason.
 */
export interface SurveyAnswerInput {
  questionId: string;
  /** SCALE questions; 1–5 unless the question's options say otherwise. */
  valueInt?: number | null;
  valueText?: string | null;
  /** PEER_NOMINATION: the colleague being named. Never the responder. */
  subjectUserId?: string | null;
}

/* ── Access administration ───────────────────────────────────────────────── */

export interface RoleMappingDto {
  id: string;
  /** An AD group DN. Membership of the group grants the role on next sync. */
  groupDn: string;
  role: Role;
  isActive: boolean;
  createdAt: string;
}

export interface RoleOverrideDto {
  id: string;
  userId: string;
  role: Role;
  reason: string;
  /** Null is permanent — allowed, but always an explicit choice. */
  expiresAt: string | null;
  user: { id: string; displayName: string; samAccountName: string };
}

/** An AD department string with no canonical mapping — the review queue. */
export interface UnmappedDepartmentDto {
  departmentRaw: string;
  userCount: number;
}

/* ── Authentication ──────────────────────────────────────────────────────── */

export interface LoginInput {
  /**
   * A `sAMAccountName`. Not an email and not a `uid` — Active Directory has
   * neither as a login attribute, and the field label says "work username" for
   * that reason rather than to be vague.
   */
  username: string;
  password: string;
}

/**
 * What the app knows about the signed-in person.
 *
 * The refresh token is NOT here and never will be: it is an httpOnly cookie by
 * design, and returning it to JavaScript would defeat the point of setting it
 * that way. `accessToken` is held in memory only — see `session-token.ts`.
 */
export interface AuthSession {
  user: UserDetail;
  accessToken: string;
  /** Set when an admin is acting as someone else; the shell shows a banner. */
  impersonatedBy: { id: string; displayName: string } | null;
}

/* ── Supplier settlement ─────────────────────────────────────────────────── */

export type PayoutStatus = 'REQUESTED' | 'APPROVED' | 'PAID' | 'REJECTED' | 'CANCELLED';

export type VendorLedgerType = 'SALE' | 'PAYOUT_HOLD' | 'PAYOUT' | 'PAYOUT_REFUND' | 'ADJUST';

/**
 * What the counter is allowed to know about its own supplier.
 *
 * Note what is absent: the full bank account. The café never needs the digits —
 * only an administrator sets them — and the counter device sits where anybody
 * can read the screen, so the server sends a mask.
 */
export interface CounterWallet {
  vendor: { id: string; name: I18nText; logoUrl: string | null; bankName: string | null } | null;
  coinBalance: number;
  heldBalance: number;
  /** Indicative. A request freezes its own rate at the moment it is made. */
  valueToman: number;
  enabled: boolean;
  tomanPerKudo: number;
  minimumCoins: number;
  bankIbanMasked: string | null;
  bankAccountHolder: string | null;
}

export interface CounterSale {
  id: string;
  cost: number;
  fulfilledAt: string | null;
  user: { displayName: string };
  reward: { title: I18nText };
  voucher: { redeemedBy: { displayName: string } | null } | null;
}

export interface VendorLedgerRow {
  id: string;
  type: VendorLedgerType;
  delta: number;
  balanceAfter: number;
  note: string | null;
  refType: string | null;
  refId: string | null;
  createdAt: string;
}

export interface PayoutDto {
  id: string;
  status: PayoutStatus;
  coins: number;
  rateTomanPerKudo: number;
  amountToman: number;
  bankAccountHolder: string | null;
  bankIban: string | null;
  decisionNote: string | null;
  paymentReference: string | null;
  createdAt: string;
  decidedAt: string | null;
  paidAt: string | null;
  requestedBy: { displayName: string };
  decidedBy: { displayName: string } | null;
  /** Present on the admin list only, where requests from every supplier mix. */
  vendor?: { id: string; name: I18nText; bankName: string | null };
}

export interface VendorBankInput {
  bankAccountHolder: string | null;
  bankIban: string | null;
  bankName: string | null;
}


/* ── Date corrections ────────────────────────────────────────────────────── */

/**
 * Both the directory value and the correction, so the editor can show what AD
 * said as well as what somebody typed. `birthday` / `joinedAt` are what sync
 * wrote; the `*Override` columns are the correction that outlives it.
 */
export interface PersonDates {
  id: string;
  displayName: string;
  birthday: string | null;
  birthdayOverride: string | null;
  birthdaySource: 'DIRECTORY' | 'ADMIN';
  joinedAt: string;
  joinedAtOverride: string | null;
  joinedAtSource: 'DIRECTORY' | 'ADMIN';
  showBirthday: boolean;
}

export interface UpdateDatesInput {
  birthday?: string | null;
  joinedAt?: string | null;
  showBirthday?: boolean;
}


/* ── Suspension ──────────────────────────────────────────────────────────── */

export interface SuspendedUserDto {
  id: string;
  displayName: string;
  samAccountName: string;
  avatarUrl: string | null;
  /** The DIRECTORY's view. A person can be suspended while AD still has them. */
  isActive: boolean;
  suspendedAt: string | null;
  suspendedReason: string | null;
  suspendedBy: { id: string; displayName: string } | null;
}


/* ── The change log ──────────────────────────────────────────────────────── */

/**
 * One recorded change.
 *
 * `actor` is nullable and that is the interesting case, not an oversight: a
 * failed sign-in has no authenticated actor, and the username that was typed may
 * belong to nobody at all. `entityLabel` is the server's best effort at a
 * readable name for the subject — null when the record has since been deleted,
 * which an audit trail is expected to outlive.
 */
export interface AuditRow {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  entityLabel: string | null;
  actor: { id: string; displayName: string; avatarUrl: string | null } | null;
  onBehalfOfId: string | null;
  before: unknown;
  after: unknown;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
}

/** Keyset paging: `nextCursor` is null at the end, never an empty page. */
export interface AuditPage {
  rows: AuditRow[];
  nextCursor: string | null;
}

export interface AuditActionGroup {
  group: string;
  actions: string[];
}

export interface AuditFilters {
  /** An exact action, or a prefix ending in a dot (`admin.`). */
  action?: string;
  actorId?: string;
  entityType?: string;
  entityId?: string;
  /** ISO days, inclusive at both ends. */
  from?: string;
  to?: string;
}

/* ── Personnel administration (HR + super admin) ─────────────────────────── */

/**
 * One person as an administrator sees them: the effective value and the
 * directory's own value, side by side, on every correctable field.
 *
 * Both are sent because a screen that showed only the effective value could not
 * answer the question an administrator actually has — "is this what AD says, or
 * is it something one of us typed?" — and because the answer decides whether
 * clearing the correction is safe.
 */
export interface PersonnelRow {
  id: string;
  samAccountName: string;
  displayName: string;
  /** `ts-EmployeeID` — the payroll number HR quotes. */
  employeeId: string | null;
  /**
   * `ts-EmploymentStatus` — Active, Inactive or Medical Leave, as the DIRECTORY
   * says. Not what decides access: `isActive` does, and the two can disagree.
   */
  employmentStatus: string | null;
  email: string | null;
  title: string | null;
  avatarUrl: string | null;
  hasDirectoryPhoto: boolean;
  isActive: boolean;
  suspendedAt: string | null;
  lastSyncedAt: string | null;

  department: DepartmentRef | null;
  departmentDirectory: DepartmentRef | null;
  departmentIsOverridden: boolean;
  /**
   * The raw AD `department` string. Present even when it mapped to nothing,
   * which is the case worth telling apart from "AD says nothing about them".
   */
  departmentRaw: string | null;

  /**
   * The squad inside the department. Free text and purely local — the directory
   * has no team attribute, so there is no directory value beside it and nothing
   * that overwrites it.
   */
  team: string | null;

  /** `YYYY-MM-DD`, company time. */
  birthday: string | null;
  birthdayDirectory: string | null;
  birthdayIsOverridden: boolean;

  joinedAt: string;
  joinedAtDirectory: string;
  joinedAtIsOverridden: boolean;

  /** Resolved on the row by the last login or sync. */
  roles: Role[];
  /** The subset granted locally rather than by an AD group — the editable part. */
  grantedRoles: Role[];
}

/** What the personnel screen asks for. `status` defaults to active server-side. */
export interface PersonnelQuery {
  q?: string;
  cursor?: string;
  status?: 'active' | 'inactive' | 'all';
  /** A department id, or `none` for people the directory places nowhere. */
  department?: string;
}

export interface DepartmentRef {
  id: string;
  slug: string;
  /** `{ en, fa }` — departments are named in both languages. */
  name: Record<string, string>;
}
