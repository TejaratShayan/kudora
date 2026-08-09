import type { KudoraApi } from '../client';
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
  CelebrationsBundle,
  CreateRecognitionInput,
  FeedQuery,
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
  SettingsBundle,
  TagDto,
  UpdateRewardInput,
  UpdateTagInput,
  UpdateVendorInput,
  UserSummary,
  VendorDto,
} from '../types';

/**
 * The real client, against `/api/v1`.
 *
 * It is written now — not later — so that "swap the mock for the API" is
 * flipping one env var rather than a refactor. The endpoint paths below are the
 * app's REQUEST of the backend, derived from the Prisma models; the response
 * types are the shapes in `../types`, which mirror the schema. If the API lands
 * with different paths, this file is the only one that changes.
 *
 * Auth is a rotating httpOnly refresh cookie (see the schema's RefreshToken
 * model), so `credentials: 'include'` is not optional and there is no token in
 * JS anywhere in this app by design.
 */

const BASE = import.meta.env.VITE_API_BASE ?? '/api/v1';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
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

  const res = await fetch(`${BASE}${path}`, {
    credentials: 'include',
    ...init,
    headers,
  });

  if (!res.ok) {
    let code: string | undefined;
    let message = `${res.status} ${res.statusText}`;
    try {
      const body = (await res.json()) as { code?: string; message?: string };
      code = body.code;
      if (body.message) message = body.message;
    } catch {
      /* non-JSON error body; the status line is all we get */
    }
    throw new ApiError(message, res.status, code);
  }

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

export const httpClient: KudoraApi = {
  getMe: () => request<MeBundle>('/me'),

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

  getLeaderboard: () =>
    request<LeaderboardRow[]>(`/leaderboard${qs({ type: 'MOST_APPRECIATED', scope: 'COMPANY' })}`),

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

  getAdminSettings: () => request<SettingsBundle>('/admin/settings'),

  /**
   * PATCH, and the whole patch or none of it. The response is the refreshed list
   * rather than a bare ok, so the screen re-renders from what the server actually
   * stored — not from what the form believes it sent.
   */
  updateAdminSettings: (updates: Record<string, unknown>) =>
    request<SettingsBundle>('/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify({ updates }),
    }),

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

  getAdminTags: () => request<AdminTagDto[]>('/admin/tags'),

  updateAdminTag: (id: string, input: UpdateTagInput) =>
    request<AdminTagDto>(`/admin/tags/${id}`, { method: 'PATCH', body: JSON.stringify(input) }),

  // DELETE retires; it never removes. Named for what it does, not for its verb.
  retireAdminTag: (id: string) => request<AdminTagDto>(`/admin/tags/${id}`, { method: 'DELETE' }),
};
