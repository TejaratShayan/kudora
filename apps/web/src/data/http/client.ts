import { clearTokens, getAccessToken, setTokens } from '../session-token';
import type { KudoraApi } from '../client';
import type {
  AdjustStockInput,
  AdminRewardDto,
  AdminTagDto,
  AuthSession,
  AvatarUploadResult,
  BulkDecisionResult,
  AdminVendorDto,
  AllowanceBundle,
  AuditActionGroup,
  AuditFilters,
  AuditPage,
  AllowanceOverrideDto,
  AllowancePreview,
  AllowanceRuleDto,
  AdminSurveyDto,
  CelebrationsBundle,
  CreateAllowanceRuleInput,
  CreateRecognitionInput,
  CreateRewardInput,
  CreateSurveyInput,
  CreateTagInput,
  CreateVendorInput,
  DepartmentSummary,
  EmojiBurstDto,
  Role,
  PersonnelRow,
  PersonnelQuery,
  RoleMappingDto,
  RoleOverrideDto,
  UnmappedDepartmentDto,
  ModerationConfig,
  FeedQuery,
  LeaderboardRow,
  LoginInput,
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
  SettingsBundle,
  SurveyAnswerInput,
  SurveyDto,
  SurveyNominee,
  SurveyQuestionType,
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
} from '../types';
import type { LeaderboardRange } from '@kudora/shared';

/**
 * The real client, against `/api/v1`.
 *
 * It is written now — not later — so that "swap the mock for the API" is
 * flipping one env var rather than a refactor. The endpoint paths below are the
 * app's REQUEST of the backend, derived from the Prisma models; the response
 * types are the shapes in `../types`, which mirror the schema. If the API lands
 * with different paths, this file is the only one that changes.
 *
 * Auth is a 15-minute BEARER access token held in memory plus a rotating
 * httpOnly refresh cookie, so `credentials: 'include'` is not optional. The API
 * accepts the token in the `Authorization` header ONLY — its guard has no
 * cookie or query-string fallback, deliberately — which is why `request()`
 * attaches it here rather than relying on the ambient cookie.
 */

/**
 * Exported because it is not only this module's concern any more: an avatar is
 * fetched by the BROWSER from an `<img>` rather than by `request()`, and it has
 * to reach the same origin. See avatarSrc in lib/avatar.ts.
 */
export const API_BASE = import.meta.env.VITE_API_BASE ?? '/api/v1';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    /**
     * The STRUCTURED half of the error, and the reason a Persian reader can be
     * told what went wrong in Persian.
     *
     * `message` is English prose written at one of 139 throw sites; translating
     * all of it server-side is a project. `details` is data — `{ required,
     * available }`, `{ retryAfterSeconds }` — so the client can build the
     * sentence in whichever language it is currently speaking. The filter has
     * always sent this; nothing read it.
     */
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}


async function send(path: string, init?: RequestInit): Promise<Response> {
  /**
   * Built with `Headers`, not by spreading.
   *
   * `RequestInit['headers']` is `HeadersInit` — a plain object, a `[key, value][]`,
   * OR a `Headers` instance. Spreading the last of those yields nothing at all,
   * because `Headers` keeps its entries behind an internal slot rather than in own
   * enumerable properties: every header a caller passed would silently vanish. No
   * call site does that today, which is exactly why it would have been found late.
   */
  const headers = new Headers({ Accept: 'application/json' });
  if (init?.body !== undefined) headers.set('Content-Type', 'application/json');
  if (init?.headers !== undefined) {
    for (const [key, value] of new Headers(init.headers)) headers.set(key, value);
  }

  const token = getAccessToken();
  if (token !== null) headers.set('Authorization', `Bearer ${token}`);


  return fetch(`${API_BASE}${path}`, { credentials: 'include', ...init, headers });
}

async function fail(res: Response): Promise<never> {
  let code: string | undefined;
  let details: unknown;
  let message = `${res.status} ${res.statusText}`;
  try {
    const body = (await res.json()) as { code?: string; message?: string; details?: unknown };
    code = body.code;
    details = body.details;
    if (body.message) message = body.message;
  } catch {
    /* non-JSON error body; the status line is all we get */
  }
  throw new ApiError(message, res.status, code, details);
}

/**
 * At most ONE refresh is ever in flight.
 *
 * Without this, the first render — which fires `/me`, the feed, the tags and the
 * notifications at once — would answer an expired token with four concurrent
 * refreshes. The API rotates the refresh token on every call and treats
 * presenting an already-rotated token as theft by revoking the whole family, so
 * four parallel refreshes do not merely waste requests: three of them log the
 * user out. Everyone waits on the same promise instead.
 */
let inFlightRefresh: Promise<boolean> | null = null;

async function refreshOnce(): Promise<boolean> {
  inFlightRefresh ??= (async () => {
    try {
      const res = await send('/auth/refresh', { method: 'POST' });
      if (!res.ok) return false;
      const body = (await res.json()) as AuthSession & { accessToken: string };
      setTokens({ accessToken: body.accessToken });
      return true;
    } catch {
      return false;
    } finally {
      // Cleared in `finally` so a failed refresh does not poison every later
      // attempt with a permanently-rejected promise.
      queueMicrotask(() => {
        inFlightRefresh = null;
      });
    }
  })();
  return inFlightRefresh;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res = await send(path, init);

  /**
   * A 401 means the 15-minute access token aged out mid-session, which is the
   * expected case rather than an error: refresh once and replay. Retried ONCE
   * only — if the replay also 401s the session is genuinely gone, and a loop
   * here would hammer the directory on every dead session.
   */
  if (res.status === 401 && !path.startsWith('/auth/')) {
    if (await refreshOnce()) res = await send(path, init);
  }

  if (!res.ok) return fail(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/**
 * Every coin-moving mutation carries an Idempotency-Key — the schema has an
 * `IdempotencyKey` model precisely so a retried send cannot double-charge, and
 * the client half of that contract belongs here.
 */
function idempotent(body: unknown): RequestInit {
  return {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(body),
  };
}

function qs(params: Record<string, string | number | undefined | null | string[]>): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) value.forEach((v) => sp.append(key, v));
    else sp.set(key, String(value));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

/**
 * `/auth/login` and `/auth/refresh` return the same shape; `/auth/me` returns
 * only the user, because by then the caller already holds a token.
 */
interface LoginBody {
  accessToken: string;
  user: AuthSession['user'];
}

export const httpClient: KudoraApi = {
  async login(input: LoginInput): Promise<AuthSession> {
    const res = await send('/auth/login', { method: 'POST', body: JSON.stringify(input) });
    if (!res.ok) return fail(res);
    const body = (await res.json()) as LoginBody;
    setTokens({ accessToken: body.accessToken });
    return { user: body.user, accessToken: body.accessToken, impersonatedBy: null };
  },

  async logout(): Promise<void> {
    try {
      await send('/auth/logout', { method: 'POST' });
    } finally {
      // The local session is dropped whatever the server said. A logout that
      // leaves the user signed in because the network blipped is the one
      // failure mode this must not have.
      clearTokens();
    }
  },

  async restoreSession(): Promise<AuthSession | null> {
    // No access token yet — the refresh cookie is the only credential a reload
    // starts with, so this call IS the restore.
    if (!(await refreshOnce())) return null;
    const me = await request<{ user: AuthSession['user']; impersonatedBy: AuthSession['impersonatedBy'] }>(
      '/auth/me',
    );
    const accessToken = getAccessToken();
    if (accessToken === null) return null;
    return { user: me.user, accessToken, impersonatedBy: me.impersonatedBy };
  },

  getMe: () => request<MeBundle>('/me'),

  /** "I have read the release notes." Once per PERSON, not per browser. */
  markReleaseNotesSeen: () => request<{ release: string }>('/me/release-notes', { method: 'PATCH' }),

  getOpenSurveys: () => request<SurveyDto[]>('/surveys'),
  submitSurvey: (surveyId: string, answers: SurveyAnswerInput[]) =>
    request<void>(`/surveys/${surveyId}/responses`, {
      method: 'POST',
      body: JSON.stringify({ answers }),
    }),

  lookupVoucher: (code: string) =>
    request<VoucherLookup>(`/vouchers/${encodeURIComponent(code)}`),
  /**
   * Idempotency-keyed like every other coin-moving call. Burning is exactly the
   * operation a counter operator retries when the till's wifi drops, and the
   * second press must not charge a second coffee.
   */
  burnVoucher: (code: string) => request<VoucherLookup>('/vouchers/burn', idempotent({ code })),

  getFeed: (query: FeedQuery) =>
    request<Page<RecognitionDto>>(
      `/recognitions${qs({
        scope: query.scope,
        tag: query.tagSlugs ?? [],
        cursor: query.cursor ?? undefined,
        limit: query.limit ?? undefined,
      })}`,
    ),

  getRecognition: (id: string) => request<RecognitionDto>(`/recognitions/${id}`),

  createRecognition: (input: CreateRecognitionInput) =>
    request<RecognitionDto[]>('/recognitions', idempotent(input)),

  toggleReaction: (recognitionId: string, emoji: string) =>
    request<RecognitionDto>(`/recognitions/${recognitionId}/reactions`, {
      method: 'POST',
      body: JSON.stringify({ emoji }),
    }),

  getTags: () => request<TagDto[]>('/tags'),

  searchUsers: (query: string) => request<UserSummary[]>(`/users${qs({ q: query, limit: 8 })}`),

  getRecentRecipients: () => request<UserSummary[]>('/users/recent-recipients'),

  getNotifications: () => request<NotificationDto[]>('/notifications'),

  markNotificationsRead: () => request<void>('/notifications/read', { method: 'POST' }),

  /*
   * `type` and `scope` used to ride along here and the API has never read
   * either — a query string describing a board this endpoint does not have.
   * `range` is a parameter it does read.
   */
  getLeaderboard: (range: LeaderboardRange) =>
    request<LeaderboardRow[]>(`/leaderboard${qs({ range })}`),

  getRewards: () => request<RewardDto[]>('/rewards'),

  getCelebrations: () => request<CelebrationsBundle>('/celebrations'),

  getVendors: () => request<VendorDto[]>('/vendors'),

  // Idempotent, like sending: a retried tap at the counter must not charge twice,
  // and must return the SAME voucher code.
  requestRedemption: (rewardId: string, notes: string | null = null) =>
    request<RequestRedemptionResult>('/redemptions', idempotent({ rewardId, notes })),

  getMyRedemptions: () => request<MyRedemptionDto[]>('/redemptions/mine'),

  cancelRedemption: (id: string) =>
    request<void>(`/redemptions/${id}/cancel`, { method: 'POST' }),

  getRedemptionQueue: (status?: RedemptionStatus) =>
    request<QueuedRedemptionDto[]>(`/admin/redemptions${qs({ status: status ?? undefined })}`),

  exportRedemptionsCsv: async () => {
    // Raw text, not request<T>(): the helper parses JSON and a CSV body is not.
    const res = await send('/admin/redemptions/export.csv');
    if (!res.ok) return fail(res);
    return res.text();
  },

  decideRedemption: (id: string, decision: 'approve' | 'reject', note: string | null) =>
    request<void>(`/admin/redemptions/${id}/${decision}`, {
      method: 'POST',
      body: JSON.stringify({ decisionNote: note }),
    }),

  bulkDecideRedemptions: (ids: string[], decision: 'APPROVE' | 'REJECT', note: string | null) =>
    request<BulkDecisionResult>('/admin/redemptions/bulk', {
      method: 'POST',
      body: JSON.stringify({ ids, decision, decisionNote: note }),
    }),

  getProfile: (userId: string) => request<ProfileBundle>(`/users/${userId}/profile`),

  getComments: (recognitionId: string) =>
    request<CommentDto[]>(`/recognitions/${recognitionId}/comments`),

  addComment: (recognitionId: string, body: string) =>
    request<CommentDto>(`/recognitions/${recognitionId}/comments`, {
      method: 'POST',
      body: JSON.stringify({ body }),
    }),

  removeComment: async (recognitionId: string, commentId: string) => {
    await request<{ ok: true }>(`/recognitions/${recognitionId}/comments/${commentId}`, {
      method: 'DELETE',
    });
  },

  getMyDates: () => request<PersonDates>('/me/dates'),

  updateMyDates: (input: UpdateDatesInput) =>
    request<PersonDates>('/me/dates', { method: 'PATCH', body: JSON.stringify(input) }),

  getPersonDates: (userId: string) => request<PersonDates>(`/admin/users/${userId}/dates`),

  updatePersonDates: (userId: string, input: UpdateDatesInput) =>
    request<PersonDates>(`/admin/users/${userId}/dates`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),

  getSuspendedUsers: () => request<SuspendedUserDto[]>('/admin/users/suspended'),

  suspendUser: async (userId: string, reason: string) => {
    await request<unknown>(`/admin/users/${userId}/suspend`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  restoreUser: async (userId: string) => {
    await request<unknown>(`/admin/users/${userId}/restore`, { method: 'POST' });
  },

  getAuditActions: () => request<AuditActionGroup[]>('/admin/audit/actions'),

  getAuditLog: (filters: AuditFilters, cursor?: string) =>
    request<AuditPage>(`/admin/audit${qs({ ...filters, cursor })}`),

  getEntityAudit: (entityType: string, entityId: string) =>
    request<AuditPage>(`/admin/audit/entity/${encodeURIComponent(entityType)}/${encodeURIComponent(entityId)}`),

  getPeople: (query: string, department?: string) =>
    request<UserSummary[]>(
      `/users${qs({ q: query, limit: 500, ...(department === undefined ? {} : { department }) })}`,
    ),

  /**
   * PUT with the raw bytes and the file's own type. NOT multipart: there is exactly
   * one file, its name is not something we would trust, and multipart parsing is an
   * attack surface that buys nothing here.
   */
  uploadAvatar: (file: Blob) =>
    request<AvatarUploadResult>('/me/avatar', {
      method: 'PUT',
      // The server decides the real format from the magic bytes; this header only
      // selects the raw body parser.
      headers: { 'Content-Type': file.type },
      body: file,
    }),

  removeAvatar: () => request<void>('/me/avatar', { method: 'DELETE' }),

  /* ── admin (feature 3) ─────────────────────────────────────────────────── */

  /* ── Personnel (HR + super admin) ────────────────────────────────────── */

  listPersonnel: (params: PersonnelQuery) =>
    request<Page<PersonnelRow>>(
      `/admin/personnel${qs({
        ...(params.q === undefined || params.q === '' ? {} : { q: params.q }),
        ...(params.cursor === undefined ? {} : { cursor: params.cursor }),
        ...(params.status === undefined ? {} : { status: params.status }),
        ...(params.department === undefined || params.department === ''
          ? {}
          : { department: params.department }),
      })}`,
    ),

  /** Null clears the correction; it does not mean "no department". */
  setPersonDepartment: (id: string, departmentId: string | null) =>
    request<PersonnelRow>(`/admin/personnel/${id}/department`, {
      method: 'PATCH',
      body: JSON.stringify({ departmentId }),
    }),

  setPersonTeam: (id: string, team: string | null) =>
    request<PersonnelRow>(`/admin/personnel/${id}/team`, {
      method: 'PATCH',
      body: JSON.stringify({ team }),
    }),

  /** Suggestions for the free-text team field. */
  listTeams: () => request<string[]>('/admin/personnel/teams'),

  /** The WHOLE locally-granted set, not a delta — last save wins, visibly. */
  setPersonRoles: (id: string, roles: Role[], reason: string) =>
    request<PersonnelRow>(`/admin/personnel/${id}/roles`, {
      method: 'PATCH',
      body: JSON.stringify({ roles, reason }),
    }),

  setPersonDates: (id: string, dates: { birthday?: string | null; joinedAt?: string | null }) =>
    request<unknown>(`/admin/users/${id}/dates`, {
      method: 'PATCH',
      body: JSON.stringify(dates),
    }),

  getAdminSettings: () => request<SettingsBundle>('/admin/settings'),

  /**
   * PATCH, and the whole patch or none of it. The response is the refreshed list
   * rather than a bare ok, so the screen re-renders from what the server actually
   * stored — not from what the form believes it sent.
   */
  resetRecognitionLimits: () =>
    request<{ resetAt: string }>('/admin/settings/recognition/reset-limits', { method: 'POST' }),

  updateAdminSettings: (updates: Record<string, unknown>) =>
    request<SettingsBundle>('/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify({ updates }),
    }),

  getDepartments: () => request<DepartmentSummary[]>('/admin/departments'),

  getAllowanceAdmin: () => request<AllowanceBundle>('/admin/allowance'),

  previewAllowance: (userId: string) =>
    request<AllowancePreview>(`/admin/allowance/preview/${userId}`),

  setAllowanceOverride: (input: { userId: string; amount: number; reason: string }) =>
    request<AllowanceOverrideDto>('/admin/allowance/overrides', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  clearAllowanceOverride: (userId: string) =>
    request<void>(`/admin/allowance/overrides/${userId}`, { method: 'DELETE' }),

  getAdminRewards: () => request<AdminRewardDto[]>('/admin/rewards'),

  updateAdminReward: (id: string, input: UpdateRewardInput) =>
    request<AdminRewardDto>(`/admin/rewards/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),

  adjustRewardStock: (id: string, input: AdjustStockInput) =>
    request<{ id: string; stock: number | null }>(`/admin/rewards/${id}/stock`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  // POST, not DELETE: nothing is deleted, and the verb should not suggest otherwise.
  retireAdminReward: (id: string) =>
    request<AdminRewardDto>(`/admin/rewards/${id}/retire`, { method: 'POST' }),

  getAdminVendors: () => request<AdminVendorDto[]>('/admin/vendors'),

  updateAdminVendor: (id: string, input: UpdateVendorInput) =>
    request<AdminVendorDto>(`/admin/vendors/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),

  // DELETE retires a supplier that has rewards and removes one that never had any.
  // The response says which, because they are genuinely different outcomes.
  retireAdminVendor: (id: string) =>
    request<{ deleted: boolean }>(`/admin/vendors/${id}`, { method: 'DELETE' }),

  getModeration: () => request<ModerationConfig>('/moderation'),

  /**
   * Written through `PATCH /admin/settings`, not a moderation-specific route.
   *
   * There is no `/admin/moderation` and there should not be: these four values
   * ARE settings — the registry already declares `moderation.forbiddenWords`
   * and its three siblings with per-key validation, and that endpoint is
   * already SUPER_ADMIN and already audited. A second write path would be a
   * second thing to secure for no gain. This client used to PATCH
   * `/admin/moderation`, which simply 404'd, so the moderation screen could
   * never save.
   *
   * Re-reads afterwards because the settings endpoint answers with the settings
   * bundle, and the caller's contract is a ModerationConfig.
   */
  async updateModeration(input: Partial<ModerationConfig>): Promise<ModerationConfig> {
    const updates: Record<string, unknown> = {};
    if (input.forbiddenWords !== undefined) updates['moderation.forbiddenWords'] = input.forbiddenWords;
    if (input.forbiddenEmojis !== undefined) updates['moderation.forbiddenEmojis'] = input.forbiddenEmojis;
    if (input.playfulPersian !== undefined) updates['moderation.playfulPersian'] = input.playfulPersian;
    if (input.servatjooEnabled !== undefined) updates['moderation.servatjooEnabled'] = input.servatjooEnabled;

    await request<unknown>('/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify({ updates }),
    });
    return request<ModerationConfig>('/moderation');
  },

  sendEmoji: (userId: string, emoji: string) =>
    request<void>(`/users/${userId}/emoji`, { method: 'POST', body: JSON.stringify({ emoji }) }),

  // POST, not GET: reading consumes them. A GET that mutates is a GET a proxy
  // will happily replay.
  claimEmojiBursts: () => request<EmojiBurstDto[]>('/me/emoji/claim', { method: 'POST' }),

  getRoleMappings: () => request<RoleMappingDto[]>('/admin/role-mappings'),

  createRoleMapping: (input: { groupDn: string; role: Role }) =>
    request<RoleMappingDto>('/admin/role-mappings', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  updateRoleMapping: (id: string, input: { role?: Role; isActive?: boolean }) =>
    request<RoleMappingDto>(`/admin/role-mappings/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),

  getRoleOverrides: () => request<RoleOverrideDto[]>('/admin/role-overrides'),

  grantRoleOverride: (input: { userId: string; role: Role; reason: string }) =>
    request<RoleOverrideDto>('/admin/role-overrides', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  revokeRoleOverride: (userId: string, role: Role) =>
    request<void>('/admin/role-overrides', {
      method: 'DELETE',
      body: JSON.stringify({ userId, role }),
    }),

  getUnmappedDepartments: () =>
    request<UnmappedDepartmentDto[]>('/admin/directory/unmapped-departments'),

  triggerDirectorySync: () => request<void>('/admin/directory/sync', { method: 'POST' }),

  /** Opens the current period and grants everyone. Idempotent — see the API. */
  triggerPeriodRollover: () => request<{ jobId: string }>('/admin/periods/rollover', { method: 'POST' }),

  getAdminTags: () => request<AdminTagDto[]>('/admin/tags'),

  createAdminTag: (input: CreateTagInput) =>
    request<AdminTagDto>('/admin/tags', { method: 'POST', body: JSON.stringify(input) }),

  // `/admin/rewards`, not `/rewards`. The latter is the employee-facing
  // catalogue and is GET-only; POSTing to it 404s.
  createAdminReward: (input: CreateRewardInput) =>
    request<AdminRewardDto>('/admin/rewards', { method: 'POST', body: JSON.stringify(input) }),

  // Same as rewards: `/vendors` is the read-only supplier list.
  createAdminVendor: (input: CreateVendorInput) =>
    request<AdminVendorDto>('/admin/vendors', { method: 'POST', body: JSON.stringify(input) }),

  /**
   * The API returns raw rows with a Prisma `_count`; the app's type says
   * `responseCount`. Mapping belongs HERE — this file is the declared adapter
   * ("if the API lands with different paths, this file is the only one that
   * changes"), and pushing `_count` into components would couple every screen
   * to Prisma's include syntax.
   */
  getAdminSurveys: async () => {
    const rows = await request<(Omit<AdminSurveyDto, 'responseCount'> & {
      _count: { responses: number };
    })[]>('/admin/surveys');
    return rows.map(({ _count, ...row }) => ({ ...row, responseCount: _count.responses }));
  },

  createSurvey: (input: CreateSurveyInput) =>
    request<AdminSurveyDto>('/admin/surveys', { method: 'POST', body: JSON.stringify(input) }),

  updateSurvey: (id: string, input: CreateSurveyInput) =>
    request<AdminSurveyDto>(`/admin/surveys/${id}`, { method: 'PATCH', body: JSON.stringify(input) }),

  setSurveyStatus: (id: string, status: SurveyStatus) =>
    request<AdminSurveyDto>(`/admin/surveys/${id}/status`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    }),

  scoreSurvey: (id: string) =>
    request<AdminSurveyDto>(`/admin/surveys/${id}/score`, { method: 'POST' }),

  getSurveyResults: async (id: string) => {
    /**
     * The server's results shape is bucket rows, and what a bucket MEANS depends
     * on the question's kind: `'all'` carrying a mean for a scale, a userId for a
     * nomination, the typed value for a choice. The screen wants those separated,
     * so the split happens once here rather than in every component that draws a
     * chart.
     *
     * Withheld results arrive with an empty `questions` array and
     * `revealed: false`, and the mapping preserves that emptiness — inventing
     * zeroes here would draw a flat chart that reads as "everyone said never"
     * instead of "you may not see this yet".
     */
    interface WireResults {
      revealed: boolean;
      responses: number;
      required?: number;
      questions: {
        id: string;
        kind: SurveyQuestionType;
        prompt: SurveyResults['questions'][number]['prompt'];
        buckets: {
          bucket: string;
          count: number;
          score: number | null;
          /* Resolved by the API: a client has no way to turn a bucket into a name. */
          user?: SurveyNominee | null;
        }[];
      }[];
    }
    const wire = await request<WireResults>(`/admin/surveys/${id}/results`);
    return {
      surveyId: id,
      responses: wire.responses,
      required: wire.required ?? 0,
      revealed: wire.revealed,
      questions: wire.questions.map((question) => ({
        questionId: question.id,
        kind: question.kind,
        prompt: question.prompt,
        meanBps: question.buckets.find((b) => b.score !== null)?.score ?? null,
        distribution: question.buckets
          .filter((b) => /^\d+$/.test(b.bucket))
          .map((b) => ({ value: Number(b.bucket), count: b.count })),
        nominations:
          question.kind === 'PEER_NOMINATION'
            ? question.buckets.map((b) => ({
                userId: b.bucket,
                user: b.user ?? null,
                count: b.count,
              }))
            : [],
      })),
    };
  },

  createAllowanceRule: (input: CreateAllowanceRuleInput) =>
    request<AllowanceRuleDto>('/admin/allowance/rules', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  updateAllowanceRule: (id: string, input: UpdateAllowanceRuleInput) =>
    request<AllowanceRuleDto>(`/admin/allowance/rules/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),

  deleteAllowanceRule: (id: string) =>
    request<void>(`/admin/allowance/rules/${id}`, { method: 'DELETE' }),

  updateAdminTag: (id: string, input: UpdateTagInput) =>
    request<AdminTagDto>(`/admin/tags/${id}`, { method: 'PATCH', body: JSON.stringify(input) }),

  // DELETE retires; it never removes. Named for what it does, not for its verb.
  retireAdminTag: (id: string) => request<AdminTagDto>(`/admin/tags/${id}`, { method: 'DELETE' }),

  /**
   * Settlement.
   *
   * No vendor id travels on any `/counter` call: the server resolves the
   * supplier from the operator's assignment, so there is nothing here for a
   * curious café to edit.
   */
  getCounterWallet: () => request<CounterWallet>('/counter/wallet'),
  getCounterSales: () => request<CounterSale[]>('/counter/sales'),
  getCounterLedger: () => request<VendorLedgerRow[]>('/counter/ledger'),
  getCounterPayouts: () => request<PayoutDto[]>('/counter/payouts'),

  requestPayout: (coins: number) =>
    request<{ id: string }>('/counter/payouts', {
      method: 'POST',
      body: JSON.stringify({ coins }),
    }),

  cancelPayout: async (id: string) => {
    await request<{ ok: true }>(`/counter/payouts/${id}/cancel`, { method: 'POST' });
  },

  getAdminPayouts: (status?: PayoutStatus | 'OPEN') =>
    request<PayoutDto[]>(`/admin/payouts${status === undefined ? '' : `?status=${status}`}`),

  approvePayout: async (id: string, note: string | null) => {
    await request<{ ok: true }>(`/admin/payouts/${id}/approve`, {
      method: 'POST',
      body: JSON.stringify({ note }),
    });
  },

  rejectPayout: async (id: string, reason: string) => {
    await request<{ ok: true }>(`/admin/payouts/${id}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  markPayoutPaid: async (id: string, reference: string) => {
    await request<{ ok: true }>(`/admin/payouts/${id}/paid`, {
      method: 'POST',
      body: JSON.stringify({ reference }),
    });
  },

  updateVendorBank: async (vendorId: string, input: VendorBankInput) => {
    await request<unknown>(`/admin/vendors/${vendorId}/bank`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },

  assignVendorOperator: async (vendorId: string, userId: string) => {
    await request<unknown>(`/admin/vendors/${vendorId}/operators`, {
      method: 'POST',
      body: JSON.stringify({ userId }),
    });
  },

  removeVendorOperator: async (vendorId: string, userId: string) => {
    await request<unknown>(`/admin/vendors/${vendorId}/operators/${userId}`, { method: 'DELETE' });
  },
};
