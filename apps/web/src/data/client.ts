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
  UserBadgeDto,
  UserSummary,
  VendorDto,
} from './types';
import { mockClient } from './mock/client';
import { httpClient } from './http/client';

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
  /** Everything the shell needs on first paint. */
  getMe(): Promise<MeBundle>;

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

  getLeaderboard(): Promise<LeaderboardRow[]>;
  getRewards(): Promise<RewardDto[]>;

  /** Today's celebrations and the next few days. Every employee may read it. */
  getCelebrations(): Promise<CelebrationsBundle>;

  /** Suppliers the storefront can be filtered by. */
  getVendors(): Promise<VendorDto[]>;

  /** Coins are held the moment this returns, not at approval. */
  requestRedemption(rewardId: string, notes?: string | null): Promise<RequestRedemptionResult>;
  getMyRedemptions(): Promise<MyRedemptionDto[]>;
  cancelRedemption(id: string): Promise<void>;

  /**
   * Admin surface (feature 3). SUPER_ADMIN for the writes, HR_ADMIN may read —
   * enforced by the server, mirrored in the UI only so the screen does not offer
   * a button that always 403s.
   */
  getAdminSettings(): Promise<SettingsBundle>;
  updateAdminSettings(updates: Record<string, unknown>): Promise<SettingsBundle>;

  getAllowanceAdmin(): Promise<AllowanceBundle>;
  previewAllowance(userId: string): Promise<AllowancePreview>;
  setAllowanceOverride(input: {
    userId: string;
    amount: number;
    reason: string;
  }): Promise<AllowanceOverrideDto>;
  clearAllowanceOverride(userId: string): Promise<void>;

  getRedemptionQueue(status?: RedemptionStatus): Promise<QueuedRedemptionDto[]>;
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

  getAdminTags(): Promise<AdminTagDto[]>;
  updateAdminTag(id: string, input: UpdateTagInput): Promise<AdminTagDto>;
  retireAdminTag(id: string): Promise<AdminTagDto>;
  getProfile(userId: string): Promise<ProfileBundle>;

  /** Raw image bytes. The server decides the format from the magic bytes. */
  uploadAvatar(file: Blob): Promise<AvatarUploadResult>;
  removeAvatar(): Promise<void>;
}

/**
 * `http` requires the API to exist. Anything else (including unset) uses the
 * mock, so `pnpm dev` works on a laptop with no Docker running.
 */
const mode = import.meta.env.VITE_API_MODE ?? 'mock';

export const api: KudoraApi = mode === 'http' ? httpClient : mockClient;

export const API_MODE = mode;
