import type {
  AdjustStockInput,
  AdminRewardDto,
  AdminTagDto,
  AvatarUploadResult,
  BulkDecisionResult,
  AdminVendorDto,
  AllowanceBundle,
  AllowanceOverrideDto,
  AllowancePreview,
  AllowanceRuleDto,
  AdminSurveyDto,
  AuditActionGroup,
  AuditFilters,
  AuditPage,
  AuthSession,
  CreateAllowanceRuleInput,
  CreateRewardInput,
  CreateSurveyInput,
  CreateTagInput,
  CreateVendorInput,
  DepartmentSummary,
  EmojiBurstDto,
  Role,
  RoleMappingDto,
  RoleOverrideDto,
  UnmappedDepartmentDto,
  ModerationConfig,
  CelebrationsBundle,
  CreateRecognitionInput,
  FeedQuery,
  LeaderboardRow,
  LoginInput,
  MeBundle,
  PersonnelRow,
  PersonnelQuery,
  MyRedemptionDto,
  NotificationDto,
  Page,
  ProfileBundle,
  QueuedRedemptionDto,
  RecognitionDto,
  RedemptionStatus,
  RequestRedemptionResult,
  RewardDto,
  SettingsBundle,
  SurveyAnswerInput,
  SurveyDto,
  SurveyResults,
  SurveyStatus,
  TagDto,
  UpdateAllowanceRuleInput,
  UpdateRewardInput,
  UpdateTagInput,
  UpdateVendorInput,
  UserSummary,
  VendorDto,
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
} from './types';
import { mockClient } from './mock/client';
import { httpClient } from './http/client';
import type { LeaderboardRange } from '@kudora/shared';

/**
 * THE data boundary.
 *
 * Every network-shaped read and write in the app goes through this interface.
 * The backend is being written in parallel and does not exist yet, so the app
 * currently runs against `mockClient`; when `/api/v1` is up, `VITE_API_MODE=http`
 * swaps in `httpClient` and NOTHING else changes — no component, no hook, no
 * query key. That is the whole point of the indirection, and it is why the
 * interface is written in terms of the product's nouns rather than in terms of
 * HTTP.
 */
export interface KudoraApi {
  /**
   * Sign in against the directory. Sets the refresh cookie server-side and
   * returns the access token in the body; the caller stores it in memory only.
   */
  login(input: LoginInput): Promise<AuthSession>;
  /** Revokes this device's session. Safe to call when already signed out. */
  logout(): Promise<void>;
  /**
   * Restore a session after a reload, using the refresh cookie the page cannot
   * read. Resolves to `null` when there is nothing to restore — which is the
   * normal answer for a first visit, not an error.
   */
  restoreSession(): Promise<AuthSession | null>;

  /** Everything the shell needs on first paint. */
  getMe(): Promise<MeBundle>;
  markReleaseNotesSeen(): Promise<{ release: string }>;

  getFeed(query: FeedQuery): Promise<Page<RecognitionDto>>;
  getRecognition(id: string): Promise<RecognitionDto>;
  createRecognition(input: CreateRecognitionInput): Promise<RecognitionDto[]>;
  toggleReaction(recognitionId: string, emoji: string): Promise<RecognitionDto>;

  getTags(): Promise<TagDto[]>;
  searchUsers(query: string): Promise<UserSummary[]>;
  /** People you have recognised recently — the composer's default roster. */
  getRecentRecipients(): Promise<UserSummary[]>;

  getNotifications(): Promise<NotificationDto[]>;
  markNotificationsRead(): Promise<void>;

  /**
   * `range` is the WINDOW, not a filter: `month` and `year` are Jalali, matching
   * the allowance period, and `season` is whatever the company declared one to
   * be — or all time on a deployment that has never declared one.
   */
  getLeaderboard(range: LeaderboardRange): Promise<LeaderboardRow[]>;
  getRewards(): Promise<RewardDto[]>;

  /** Today's celebrations and the next few days. Every employee may read it. */
  getCelebrations(): Promise<CelebrationsBundle>;

  /** Suppliers the storefront can be filtered by. */
  getVendors(): Promise<VendorDto[]>;

  /** Surveys I can answer now, with whether I already have. */
  getOpenSurveys(): Promise<SurveyDto[]>;
  /** Answering again REPLACES the previous answers; it is not refused. */
  submitSurvey(surveyId: string, answers: SurveyAnswerInput[]): Promise<void>;

  /**
   * Look a café voucher up by its typed or scanned code, WITHOUT burning it.
   * Café operators only. Returns the item and the customer's name — never a
   * balance, never a profile.
   */
  lookupVoucher(code: string): Promise<VoucherLookup>;
  /** Burn it. Records which operator did, so counter disputes are resolvable. */
  burnVoucher(code: string): Promise<VoucherLookup>;

  /** Coins are held the moment this returns, not at approval. */
  requestRedemption(rewardId: string, notes?: string | null): Promise<RequestRedemptionResult>;
  getMyRedemptions(): Promise<MyRedemptionDto[]>;
  cancelRedemption(id: string): Promise<void>;

  /**
   * Admin surface (feature 3). SUPER_ADMIN for the writes, HR_ADMIN may read —
   * enforced by the server, mirrored in the UI only so the screen does not offer
   * a button that always 403s.
   */
  /* ── Personnel (HR + super admin) ────────────────────────────────────── */
  listPersonnel(params: PersonnelQuery): Promise<Page<PersonnelRow>>;
  setPersonDepartment(id: string, departmentId: string | null): Promise<PersonnelRow>;
  setPersonTeam(id: string, team: string | null): Promise<PersonnelRow>;
  listTeams(): Promise<string[]>;
  setPersonRoles(id: string, roles: Role[], reason: string): Promise<PersonnelRow>;
  setPersonDates(
    id: string,
    dates: { birthday?: string | null; joinedAt?: string | null },
  ): Promise<unknown>;

  getAdminSettings(): Promise<SettingsBundle>;
  updateAdminSettings(updates: Record<string, unknown>): Promise<SettingsBundle>;
  /** Clears the per-day and per-recipient send limits for everybody, from now. */
  resetRecognitionLimits(): Promise<{ resetAt: string }>;

  /** Every department, so a rule can be written for one that has none yet. */
  getDepartments(): Promise<DepartmentSummary[]>;
  getAllowanceAdmin(): Promise<AllowanceBundle>;
  previewAllowance(userId: string): Promise<AllowancePreview>;
  setAllowanceOverride(input: {
    userId: string;
    amount: number;
    reason: string;
  }): Promise<AllowanceOverrideDto>;
  clearAllowanceOverride(userId: string): Promise<void>;

  getRedemptionQueue(status?: RedemptionStatus): Promise<QueuedRedemptionDto[]>;
  /**
   * The queue as CSV text. Text rather than a URL because the API wants a
   * bearer header a plain <a href> cannot carry; the screen turns it into a
   * Blob download.
   */
  exportRedemptionsCsv(): Promise<string>;
  decideRedemption(id: string, decision: 'approve' | 'reject', note: string | null): Promise<void>;
  bulkDecideRedemptions(
    ids: string[],
    decision: 'APPROVE' | 'REJECT',
    note: string | null,
  ): Promise<BulkDecisionResult>;

  getAdminRewards(): Promise<AdminRewardDto[]>;
  updateAdminReward(id: string, input: UpdateRewardInput): Promise<AdminRewardDto>;
  adjustRewardStock(id: string, input: AdjustStockInput): Promise<{ id: string; stock: number | null }>;
  retireAdminReward(id: string): Promise<AdminRewardDto>;

  getAdminVendors(): Promise<AdminVendorDto[]>;
  updateAdminVendor(id: string, input: UpdateVendorInput): Promise<AdminVendorDto>;
  /** Retires when the vendor supplies anything; deletes only when it never has. */
  retireAdminVendor(id: string): Promise<{ deleted: boolean }>;

  /**
   * Moderation. Readable by anyone signed in — the give flow needs the word list
   * to check a message before sending, and the wall needs to know whether
   * Servatjoo mode is on. Writable by administrators only, which the server
   * enforces.
   */
  getModeration(): Promise<ModerationConfig>;
  updateModeration(input: Partial<ModerationConfig>): Promise<ModerationConfig>;

  /** Throw one emoji at a colleague. It rains on their wall, once. */
  sendEmoji(userId: string, emoji: string): Promise<void>;
  /**
   * Emoji waiting for ME, and consuming them.
   *
   * Reading CLEARS them, which is why this is a mutation-shaped call rather than
   * a query: the rain plays once. Leaving them queued would mean a burst on
   * every navigation for the rest of the day.
   */
  claimEmojiBursts(): Promise<EmojiBurstDto[]>;

  /**
   * Access administration. Reads for HR too; writes are SUPER_ADMIN — role
   * assignment is how everything else is granted, so it is the most guarded
   * write in the product.
   */
  getRoleMappings(): Promise<RoleMappingDto[]>;
  createRoleMapping(input: { groupDn: string; role: Role }): Promise<RoleMappingDto>;
  updateRoleMapping(id: string, input: { role?: Role; isActive?: boolean }): Promise<RoleMappingDto>;
  getRoleOverrides(): Promise<RoleOverrideDto[]>;
  grantRoleOverride(input: {
    userId: string;
    role: Role;
    reason: string;
  }): Promise<RoleOverrideDto>;
  revokeRoleOverride(userId: string, role: Role): Promise<void>;
  getUnmappedDepartments(): Promise<UnmappedDepartmentDto[]>;
  /** Queue a directory sync now, rather than waiting for the schedule. */
  triggerDirectorySync(): Promise<void>;
  triggerPeriodRollover(): Promise<{ jobId: string }>;

  getAdminTags(): Promise<AdminTagDto[]>;
  createAdminTag(input: CreateTagInput): Promise<AdminTagDto>;
  updateAdminTag(id: string, input: UpdateTagInput): Promise<AdminTagDto>;
  retireAdminTag(id: string): Promise<AdminTagDto>;

  /**
   * Configuration writes.
   *
   * Every one of these already existed on the API and had no way in from the
   * web app, which is what made "admin-editable" true of the backend and false
   * of the product. Creating is separated from updating because the API
   * separates them: a slug is settable exactly once.
   */
  createAdminReward(input: CreateRewardInput): Promise<AdminRewardDto>;
  createAdminVendor(input: CreateVendorInput): Promise<AdminVendorDto>;

  /** Every survey in every state, not just the open ones an employee answers. */
  getAdminSurveys(): Promise<AdminSurveyDto[]>;
  createSurvey(input: CreateSurveyInput): Promise<AdminSurveyDto>;
  /**
   * The whole survey again. Before anyone has answered, anything may change;
   * after, only the title, description, question wording and closing date —
   * the server refuses the rest by name.
   */
  updateSurvey(id: string, input: CreateSurveyInput): Promise<AdminSurveyDto>;
  setSurveyStatus(id: string, status: SurveyStatus): Promise<AdminSurveyDto>;
  /** Close-out: materialise aggregates and award survey badges. Irreversible. */
  scoreSurvey(id: string): Promise<AdminSurveyDto>;
  /** Withheld below the survey's own floor — the server decides, not the caller. */
  getSurveyResults(id: string): Promise<SurveyResults>;

  createAllowanceRule(input: CreateAllowanceRuleInput): Promise<AllowanceRuleDto>;
  updateAllowanceRule(id: string, input: UpdateAllowanceRuleInput): Promise<AllowanceRuleDto>;
  deleteAllowanceRule(id: string): Promise<void>;
  getProfile(userId: string): Promise<ProfileBundle>;

  /**
   * Everybody, for the directory screen. The same endpoint the recipient picker
   * searches — one question asked with a different limit, so the exclusions
   * (service accounts, leavers) cannot drift between the two.
   */
  getPeople(query: string, department?: string): Promise<UserSummary[]>;

  /** Suspension is separate from the directory's own active flag — see the API. */
  getSuspendedUsers(): Promise<SuspendedUserDto[]>;
  suspendUser(userId: string, reason: string): Promise<void>;
  restoreUser(userId: string): Promise<void>;

  /**
   * The change log.
   *
   * The filter vocabulary comes from the server's own constant rather than from
   * a distinct scan of the table, so an action that has never yet happened is
   * still filterable — which is the day somebody needs it.
   */
  getAuditActions(): Promise<AuditActionGroup[]>;
  getAuditLog(filters: AuditFilters, cursor?: string): Promise<AuditPage>;
  /** Everything that ever happened to one record, newest first. */
  getEntityAudit(entityType: string, entityId: string): Promise<AuditPage>;

  /**
   * Birthday and joining date, with the directory values alongside.
   *
   * Two endpoints rather than one with a permission branch: a joining date is an
   * employment fact that decides anniversary awards and the prorated first
   * allowance, so it is HR's to set and the self-service shape does not carry it.
   */
  /** Replies. Only readable by somebody who can see the recognition itself. */
  getComments(recognitionId: string): Promise<CommentDto[]>;
  addComment(recognitionId: string, body: string): Promise<CommentDto>;
  removeComment(recognitionId: string, commentId: string): Promise<void>;

  getMyDates(): Promise<PersonDates>;
  updateMyDates(input: UpdateDatesInput): Promise<PersonDates>;
  getPersonDates(userId: string): Promise<PersonDates>;
  updatePersonDates(userId: string, input: UpdateDatesInput): Promise<PersonDates>;

  /** Raw image bytes. The server decides the format from the magic bytes. */
  uploadAvatar(file: Blob): Promise<AvatarUploadResult>;
  removeAvatar(): Promise<void>;

  /**
   * Supplier settlement.
   *
   * The `counter*` calls are scoped server-side to the caller's own supplier —
   * no vendor id is ever sent, so a café cannot read another one's money by
   * changing a parameter.
   */
  getCounterWallet(): Promise<CounterWallet>;
  getCounterSales(): Promise<CounterSale[]>;
  getCounterLedger(): Promise<VendorLedgerRow[]>;
  getCounterPayouts(): Promise<PayoutDto[]>;
  requestPayout(coins: number): Promise<{ id: string }>;
  cancelPayout(id: string): Promise<void>;

  /** `status` accepts a single state or 'OPEN' — the queue an admin works from. */
  getAdminPayouts(status?: PayoutStatus | 'OPEN'): Promise<PayoutDto[]>;
  approvePayout(id: string, note: string | null): Promise<void>;
  rejectPayout(id: string, reason: string): Promise<void>;
  markPayoutPaid(id: string, reference: string): Promise<void>;

  updateVendorBank(vendorId: string, input: VendorBankInput): Promise<void>;
  assignVendorOperator(vendorId: string, userId: string): Promise<void>;
  removeVendorOperator(vendorId: string, userId: string): Promise<void>;
}

/**
 * `http` requires the API to exist. Anything else (including unset) uses the
 * mock, so `pnpm dev` works on a laptop with no Docker running.
 */
const mode = import.meta.env.VITE_API_MODE ?? 'mock';

export const api: KudoraApi = mode === 'http' ? httpClient : mockClient;

export const API_MODE = mode;
