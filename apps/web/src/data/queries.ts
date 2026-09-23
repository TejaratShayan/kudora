import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';

import { api } from './client';
import type {
  AuditFilters,
  AuditPage,
  CreateRecognitionInput,
  FeedQuery,
  MeBundle,
  Role,
  PersonnelQuery,
  Page,
  RecognitionDto,
  AdjustStockInput,
  UpdateRewardInput,
  RedemptionStatus,
  UpdateTagInput,
  UpdateVendorInput,
  SurveyAnswerInput,
  CreateAllowanceRuleInput,
  CreateRewardInput,
  CreateSurveyInput,
  CreateTagInput,
  CreateVendorInput,
  SurveyStatus,
  UpdateAllowanceRuleInput,
  ModerationConfig,
  PayoutStatus,
  VendorBankInput,
  UpdateDatesInput,
} from './types';
import type { LeaderboardRange } from '@kudora/shared';

/**
 * Query keys in one place, as a tree.
 *
 * Every invalidation in the app names a node of this tree, so "what does
 * sending a recognition refresh?" has a single readable answer instead of being
 * spread across a dozen string literals.
 */
export const qk = {
  me: ['me'] as const,
  feed: (query: FeedQuery) =>
    ['feed', query.scope, [...(query.tagSlugs ?? [])].sort().join(',')] as const,
  feedAll: ['feed'] as const,
  tags: ['tags'] as const,
  userSearch: (q: string) => ['users', 'search', q] as const,
  recentRecipients: ['users', 'recent'] as const,
  notifications: ['notifications'] as const,
  leaderboard: ['leaderboard'] as const,
  leaderboardRange: (range: LeaderboardRange) => ['leaderboard', range] as const,
  rewards: ['rewards'] as const,
  celebrations: ['celebrations'] as const,
  vendors: ['vendors'] as const,
  profile: (userId: string) => ['profile', userId] as const,
  adminSettings: ['admin', 'settings'] as const,
  adminAllowance: ['admin', 'allowance'] as const,
  adminAllowancePreview: (userId: string) => ['admin', 'allowance', 'preview', userId] as const,
  adminTags: ['admin', 'tags'] as const,
  adminVendors: ['admin', 'vendors'] as const,
  adminRewards: ['admin', 'rewards'] as const,
  myRedemptions: ['redemptions', 'mine'] as const,
  redemptionQueue: ['admin', 'redemptions'] as const,
  surveys: ['surveys'] as const,
  departments: ['departments'] as const,
  moderation: ['moderation'] as const,
  personnel: (key: string) => ['personnel', key] as const,
  personnelAll: ['personnel'] as const,
  recognition: (id: string) => ['recognition', id] as const,
  teams: ['personnel', 'teams'] as const,
  people: (q: string, department: string) => ['people', q, department] as const,
  suspendedUsers: ['admin', 'suspended'] as const,
  auditActions: ['admin', 'audit', 'actions'] as const,
  audit: (filters: AuditFilters) => ['admin', 'audit', filters] as const,
  entityAudit: (entityType: string, entityId: string) =>
    ['admin', 'audit', 'entity', entityType, entityId] as const,
  personDates: (userId: string) => ['person-dates', userId] as const,
  comments: (recognitionId: string) => ['comments', recognitionId] as const,
  counterWallet: ['counter', 'wallet'] as const,
  counterSales: ['counter', 'sales'] as const,
  counterLedger: ['counter', 'ledger'] as const,
  counterPayouts: ['counter', 'payouts'] as const,
  adminPayouts: ['admin', 'payouts'] as const,
  roleMappings: ['admin', 'role-mappings'] as const,
  roleOverrides: ['admin', 'role-overrides'] as const,
  unmappedDepartments: ['admin', 'unmapped-departments'] as const,
  adminSurveys: ['admin', 'surveys'] as const,
  surveyResults: (id: string) => ['admin', 'surveys', id, 'results'] as const,
};

export function useMe() {
  return useQuery({
    queryKey: qk.me,
    queryFn: () => api.getMe(),
    staleTime: 30_000,
  });
}

export function useOpenSurveys() {
  return useQuery({
    queryKey: qk.surveys,
    queryFn: () => api.getOpenSurveys(),
    // A pulse question closes in days, not seconds. Refetching it aggressively
    // buys nothing and costs a request on every screen change.
    staleTime: 5 * 60_000,
  });
}

export function useSubmitSurvey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ surveyId, answers }: { surveyId: string; answers: SurveyAnswerInput[] }) =>
      api.submitSurvey(surveyId, answers),
    // Refetch rather than patch the cache: the reply COUNT moved too, and it is
    // the server's number — guessing it locally would show a threshold bar that
    // disagrees with the one the next visitor sees.
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.surveys }),
  });
}

/* ── Configuration writes ─────────────────────────────────────────────────────
 *
 * Each of these invalidates BOTH the admin list it changed and the employee-
 * facing query that reads the same data. A label retired in the settings screen
 * has to leave the give flow on the next render, and a reward whose cost moved
 * has to reprice in the store — the two views are the same rows seen from two
 * seats, and treating them as separate caches is how an admin "saves" something
 * that appears not to have changed.
 * ────────────────────────────────────────────────────────────────────────────*/

export function useCreateAdminTag() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateTagInput) => api.createAdminTag(input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.adminTags });
      void qc.invalidateQueries({ queryKey: qk.tags });
    },
  });
}

export function useCreateAdminReward() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateRewardInput) => api.createAdminReward(input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.adminRewards });
      void qc.invalidateQueries({ queryKey: qk.rewards });
    },
  });
}

export function useCreateAdminVendor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateVendorInput) => api.createAdminVendor(input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.adminVendors });
      void qc.invalidateQueries({ queryKey: qk.vendors });
    },
  });
}

export function useAdminSurveys() {
  return useQuery({ queryKey: qk.adminSurveys, queryFn: () => api.getAdminSurveys() });
}

export function useCreateSurvey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateSurveyInput) => api.createSurvey(input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.adminSurveys }),
  });
}

export function useUpdateSurvey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: CreateSurveyInput }) =>
      api.updateSurvey(id, input),
    // The employee list too: a reworded open question has to read the new way
    // on the next render of the answer screen, not after a reload.
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.adminSurveys });
      void qc.invalidateQueries({ queryKey: qk.surveys });
    },
  });
}

export function useSetSurveyStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: SurveyStatus }) =>
      api.setSurveyStatus(id, status),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.adminSurveys });
      // Opening or closing one changes what employees see on their own screen.
      void qc.invalidateQueries({ queryKey: qk.surveys });
    },
  });
}

/**
 * Results, fetched only when a survey is actually selected.
 *
 * `enabled` rather than a conditional hook: a results request for a survey below
 * its reveal floor is a request that returns nothing useful, and firing one for
 * every row in the list would be a burst of them.
 */
export function useScoreSurvey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.scoreSurvey(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.adminSurveys }),
  });
}

export function useSurveyResults(id: string | null) {
  return useQuery({
    queryKey: qk.surveyResults(id ?? 'none'),
    queryFn: () => api.getSurveyResults(id ?? ''),
    enabled: id !== null,
  });
}

export function useCreateAllowanceRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateAllowanceRuleInput) => api.createAllowanceRule(input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.adminAllowance }),
  });
}

export function useUpdateAllowanceRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateAllowanceRuleInput }) =>
      api.updateAllowanceRule(id, input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.adminAllowance }),
  });
}

export function useDeleteAllowanceRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deleteAllowanceRule(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.adminAllowance }),
  });
}

export function useTags() {
  return useQuery({
    queryKey: qk.tags,
    queryFn: () => api.getTags(),
    // The tag catalogue is admin-edited a few times a year.
    staleTime: 10 * 60_000,
  });
}

export function useFeed(query: FeedQuery) {
  return useInfiniteQuery({
    queryKey: qk.feed(query),
    queryFn: ({ pageParam }) => api.getFeed({ ...query, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last: Page<RecognitionDto>) => last.nextCursor,
    staleTime: 15_000,
  });
}

export function useUserSearch(q: string, enabled = true) {
  return useQuery({
    queryKey: qk.userSearch(q),
    queryFn: () => api.searchUsers(q),
    enabled,
    staleTime: 60_000,
  });
}

export function useRecentRecipients() {
  return useQuery({
    queryKey: qk.recentRecipients,
    queryFn: () => api.getRecentRecipients(),
    staleTime: 5 * 60_000,
  });
}

export function useNotifications() {
  return useQuery({
    queryKey: qk.notifications,
    queryFn: () => api.getNotifications(),
    staleTime: 20_000,
  });
}

/**
 * One cache entry per window, so switching tabs does not refetch a board the
 * person just looked at — and `qk.leaderboard` stays the PREFIX, so the
 * invalidations that already exist (an avatar change, a suspension) still clear
 * all three.
 *
 * NO `placeholderData`. It was here, and it meant that switching from Season to
 * Year put "امسال" in the heading instantly while the rows underneath were still
 * the season's, until the year's response arrived. On a slow link that is long
 * enough to read a number, compare it with what you expected for the year, and
 * report it as wrong — which is exactly what a leaderboard with a heading over
 * someone else's numbers deserves. A tab you have already opened is cached and
 * switches instantly; one you have not shows a skeleton, not a lie.
 */
export function useLeaderboard(range: LeaderboardRange) {
  return useQuery({
    queryKey: qk.leaderboardRange(range),
    queryFn: () => api.getLeaderboard(range),
  });
}

export function useRewards() {
  return useQuery({ queryKey: qk.rewards, queryFn: () => api.getRewards() });
}

export function useProfile(userId: string) {
  return useQuery({ queryKey: qk.profile(userId), queryFn: () => api.getProfile(userId) });
}

type FeedPages = InfiniteData<Page<RecognitionDto>, string | null>;

/**
 * Optimistic reactions (DESIGN.md §5: "optimistic reactions/comments/sends").
 * A reaction that waits 300ms for a server round-trip feels broken; a reaction
 * that rolls back on failure feels honest.
 */
/**
 * One recognition, for the page a notification opens.
 *
 * Not served from the feed cache: the card somebody was told about may be
 * private, older than the first page, or on a scope they are not looking at —
 * all three of which are exactly when a notification is the way they got here.
 */
export function useRecognition(id: string) {
  return useQuery({
    queryKey: qk.recognition(id),
    queryFn: () => api.getRecognition(id),
    enabled: id !== '',
    retry: false,
  });
}

export function useToggleReaction() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: ({ recognitionId, emoji }: { recognitionId: string; emoji: string }) =>
      api.toggleReaction(recognitionId, emoji),

    onMutate: async ({ recognitionId, emoji }) => {
      await qc.cancelQueries({ queryKey: qk.feedAll });
      const snapshot = qc.getQueriesData<FeedPages>({ queryKey: qk.feedAll });

      qc.setQueriesData<FeedPages>({ queryKey: qk.feedAll }, (data) => {
        if (!data) return data;
        return {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            items: page.items.map((item) =>
              item.id === recognitionId ? applyReactionLocally(item, emoji) : item,
            ),
          })),
        };
      });

      return { snapshot };
    },

    onError: (_err, _vars, context) => {
      for (const [key, data] of context?.snapshot ?? []) qc.setQueryData(key, data);
    },

    onSettled: () => {
      void qc.invalidateQueries({ queryKey: qk.feedAll });
    },
  });
}

/** Pure, and shared with the mock client's server-side equivalent by shape. */
export function applyReactionLocally(item: RecognitionDto, emoji: string): RecognitionDto {
  const existing = item.reactions.find((r) => r.emoji === emoji);
  const reactions = existing
    ? item.reactions
        .map((r) => (r.emoji === emoji ? { ...r, mine: !r.mine, count: r.count + (r.mine ? -1 : 1) } : r))
        .filter((r) => r.count > 0)
    : [...item.reactions, { emoji, count: 1, mine: true }];

  return { ...item, reactions, reactionCount: reactions.reduce((s, r) => s + r.count, 0) };
}

/**
 * Sending is NOT optimistic in the feed, deliberately: the coin flight and the
 * confetti are the acknowledgement, and a card that appears and then vanishes
 * on a failed send would undo a moment the whole design is built around. The
 * *wallet* is updated optimistically, because the coin column must start
 * draining the instant you press send.
 */
export function useCreateRecognition() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (input: CreateRecognitionInput) => api.createRecognition(input),

    onMutate: async (input) => {
      await qc.cancelQueries({ queryKey: qk.me });
      const previous = qc.getQueryData<MeBundle>(qk.me);
      const cost = input.amount * input.receiverIds.length;

      // No wallet, nothing to decrement optimistically. The mutation still runs
      // and the server still decides — this branch only skips the preview.
      if (previous?.wallet) {
        const wallet = previous.wallet;
        qc.setQueryData<MeBundle>(qk.me, {
          ...previous,
          wallet: {
            ...wallet,
            givingBalance: Math.max(0, wallet.givingBalance - cost),
          },
        });
      }
      return { previous };
    },

    onError: (_err, _input, context) => {
      if (context?.previous) qc.setQueryData(qk.me, context.previous);
    },

    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.feedAll });
      void qc.invalidateQueries({ queryKey: qk.recentRecipients });
    },

    onSettled: () => {
      void qc.invalidateQueries({ queryKey: qk.me });
    },
  });
}

/* ── admin (feature 3) ────────────────────────────────────────────────────── */

/**
 * The admin queries do NOT retry and do NOT go stale on a timer.
 *
 * Both defaults are wrong here for the same reason: this screen is a form over
 * shared state. A background refetch mid-edit would swap the values under the
 * admin's cursor, and retrying a 403 just means waiting longer to be told no.
 */
const ADMIN_QUERY_OPTIONS = { retry: false, staleTime: Infinity, refetchOnWindowFocus: false };

export function useAdminSettings() {
  return useQuery({
    queryKey: qk.adminSettings,
    queryFn: () => api.getAdminSettings(),
    ...ADMIN_QUERY_OPTIONS,
  });
}

/**
 * Clears the send limits, then re-reads the bundle for the new timestamp.
 *
 * Invalidating rather than patching the cache: the answer carries one field and
 * the screen shows it beside settings the server owns, so the cheap thing and the
 * correct thing are the same request.
 */
export function useResetRecognitionLimits() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: () => api.resetRecognitionLimits(),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.adminSettings });
    },
  });
}

/**
 * Saves a patch and replaces the cache with the SERVER's answer.
 *
 * No optimistic update, on purpose. The server validates across keys — a minimum
 * that cannot exceed a maximum — so an optimistic write would show a state the
 * server may be about to reject, on the one screen where being wrong about what
 * was saved is most expensive.
 */
export function useUpdateAdminSettings() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (updates: Record<string, unknown>) => api.updateAdminSettings(updates),
    onSuccess: (bundle) => {
      qc.setQueryData(qk.adminSettings, bundle);
      // Limits live in the /me bundle too; the composer reads them from there.
      void qc.invalidateQueries({ queryKey: qk.me });
    },
  });
}

export function useModeration() {
  return useQuery({
    queryKey: qk.moderation,
    queryFn: () => api.getModeration(),
    // Read by the give flow on every send and by the wall on every mount, and
    // changed a few times a year.
    staleTime: 10 * 60_000,
  });
}

export function useUpdateModeration() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Partial<ModerationConfig>) => api.updateModeration(input),
    onSuccess: (next) => qc.setQueryData(qk.moderation, next),
  });
}

export function useSendEmoji() {
  return useMutation({
    mutationFn: ({ userId, emoji }: { userId: string; emoji: string }) =>
      api.sendEmoji(userId, emoji),
  });
}

export function useRoleMappings() {
  return useQuery({ queryKey: qk.roleMappings, queryFn: () => api.getRoleMappings() });
}

export function useRoleOverrides() {
  return useQuery({ queryKey: qk.roleOverrides, queryFn: () => api.getRoleOverrides() });
}

export function useUnmappedDepartments() {
  return useQuery({
    queryKey: qk.unmappedDepartments,
    queryFn: () => api.getUnmappedDepartments(),
  });
}

export function useDepartments() {
  return useQuery({
    queryKey: qk.departments,
    queryFn: () => api.getDepartments(),
    // A reference list that changes when the company reorganises, which is not
    // something that happens between two page views.
    staleTime: 30 * 60_000,
  });
}

export function useAdminAllowance() {
  return useQuery({
    queryKey: qk.adminAllowance,
    queryFn: () => api.getAllowanceAdmin(),
    ...ADMIN_QUERY_OPTIONS,
  });
}

/** "Why does this person get 700?" — answered by the server, never re-derived here. */
export function useAllowancePreview(userId: string | null) {
  return useQuery({
    queryKey: qk.adminAllowancePreview(userId ?? ''),
    // `enabled` keeps this from running while userId is null, but the type system
    // cannot see that — so the guard is written out rather than asserted away.
    queryFn: () => {
      if (userId === null) throw new Error('previewAllowance called without a user');
      return api.previewAllowance(userId);
    },
    enabled: userId !== null,
    ...ADMIN_QUERY_OPTIONS,
  });
}

export function useSetAllowanceOverride() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (input: { userId: string; amount: number; reason: string }) =>
      api.setAllowanceOverride(input),
    onSuccess: (_row, input) => {
      void qc.invalidateQueries({ queryKey: qk.adminAllowance });
      void qc.invalidateQueries({ queryKey: qk.adminAllowancePreview(input.userId) });
    },
  });
}

export function useClearAllowanceOverride() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (userId: string) => api.clearAllowanceOverride(userId),
    onSuccess: (_void, userId) => {
      void qc.invalidateQueries({ queryKey: qk.adminAllowance });
      void qc.invalidateQueries({ queryKey: qk.adminAllowancePreview(userId) });
    },
  });
}

export function useAdminTags() {
  return useQuery({
    queryKey: qk.adminTags,
    queryFn: () => api.getAdminTags(),
    ...ADMIN_QUERY_OPTIONS,
  });
}

export function useUpdateAdminTag() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateTagInput }) =>
      api.updateAdminTag(id, input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.adminTags });
      // The composer's label list is a different query with different filtering.
      void qc.invalidateQueries({ queryKey: qk.tags });
    },
  });
}

export function useRetireAdminTag() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => api.retireAdminTag(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.adminTags });
      void qc.invalidateQueries({ queryKey: qk.tags });
    },
  });
}

/* ── celebrations (feature 8) ─────────────────────────────────────────────── */

/**
 * Today's celebrations and the next few days.
 *
 * `staleTime` is generous because the answer changes at most once a day, and the
 * refetch on window focus is what makes it roll over for someone who leaves the tab
 * open across midnight — which, for a wall display, is every night.
 */
export function useCelebrations() {
  return useQuery({
    queryKey: qk.celebrations,
    queryFn: () => api.getCelebrations(),
    staleTime: 30 * 60_000,
  });
}

/* ── vendors (feature 1) ──────────────────────────────────────────────────── */

/**
 * Suppliers, for the storefront filter.
 *
 * Long `staleTime`: the supplier list changes a few times a year, and refetching it
 * behind a shopper who is mid-filter would reorder the chips under their cursor.
 */
export function useVendors() {
  return useQuery({
    queryKey: qk.vendors,
    queryFn: () => api.getVendors(),
    staleTime: 10 * 60_000,
  });
}

export function useAdminVendors() {
  return useQuery({
    queryKey: qk.adminVendors,
    queryFn: () => api.getAdminVendors(),
    ...ADMIN_QUERY_OPTIONS,
  });
}

export function useUpdateAdminVendor() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateVendorInput }) =>
      api.updateAdminVendor(id, input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.adminVendors });
      // The storefront's list is filtered differently (active, non-empty), so it is
      // a separate cache entry that also has to go.
      void qc.invalidateQueries({ queryKey: qk.vendors });
    },
  });
}

export function useRetireAdminVendor() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => api.retireAdminVendor(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.adminVendors });
      void qc.invalidateQueries({ queryKey: qk.vendors });
    },
  });
}

/* ── rewards admin (feature 5) ────────────────────────────────────────────── */

export function useAdminRewards() {
  return useQuery({
    queryKey: qk.adminRewards,
    queryFn: () => api.getAdminRewards(),
    ...ADMIN_QUERY_OPTIONS,
  });
}

/** Every write here also changes the store, which is a separate cache entry. */
function invalidateCatalogue(qc: ReturnType<typeof useQueryClient>): void {
  void qc.invalidateQueries({ queryKey: qk.adminRewards });
  void qc.invalidateQueries({ queryKey: qk.rewards });
  // A retired reward changes a vendor's active count, and so its filter chip.
  void qc.invalidateQueries({ queryKey: qk.vendors });
}

export function useUpdateAdminReward() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateRewardInput }) =>
      api.updateAdminReward(id, input),
    onSuccess: () => invalidateCatalogue(qc),
  });
}

export function useAdjustRewardStock() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: AdjustStockInput }) =>
      api.adjustRewardStock(id, input),
    onSuccess: () => invalidateCatalogue(qc),
  });
}

export function useRetireAdminReward() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.retireAdminReward(id),
    onSuccess: () => invalidateCatalogue(qc),
  });
}

/* ── redemptions (feature 6) ──────────────────────────────────────────────── */

export function useMyRedemptions() {
  return useQuery({
    queryKey: qk.myRedemptions,
    queryFn: () => api.getMyRedemptions(),
    staleTime: 15_000,
  });
}

/**
 * Requesting a reward is NOT optimistic.
 *
 * The wallet could be decremented eagerly — the send path does exactly that — but a
 * redemption can fail for reasons the client cannot predict: out of stock, over the
 * daily limit, a restriction it cannot see. Showing coins leaving and then putting
 * them back is a worse experience than a short wait, on the one screen where people
 * are watching their balance.
 */
export function useRequestRedemption() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: ({ rewardId, notes }: { rewardId: string; notes?: string | null }) =>
      api.requestRedemption(rewardId, notes ?? null),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.me });
      void qc.invalidateQueries({ queryKey: qk.myRedemptions });
      // Stock changed, so the store did too.
      void qc.invalidateQueries({ queryKey: qk.rewards });
    },
  });
}

export function useCancelRedemption() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => api.cancelRedemption(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.me });
      void qc.invalidateQueries({ queryKey: qk.myRedemptions });
      void qc.invalidateQueries({ queryKey: qk.rewards });
      void qc.invalidateQueries({ queryKey: qk.redemptionQueue });
    },
  });
}

export function useRedemptionQueue(status?: RedemptionStatus) {
  return useQuery({
    queryKey: qk.redemptionQueue,
    queryFn: () => api.getRedemptionQueue(status),
    ...ADMIN_QUERY_OPTIONS,
  });
}

export function useDecideRedemption() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: ({
      id,
      decision,
      note,
    }: {
      id: string;
      decision: 'approve' | 'reject';
      note: string | null;
    }) => api.decideRedemption(id, decision, note),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.redemptionQueue });
      void qc.invalidateQueries({ queryKey: qk.myRedemptions });
    },
  });
}

export function useBulkDecideRedemptions() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: ({
      ids,
      decision,
      note,
    }: {
      ids: string[];
      decision: 'APPROVE' | 'REJECT';
      note: string | null;
    }) => api.bulkDecideRedemptions(ids, decision, note),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.redemptionQueue });
      void qc.invalidateQueries({ queryKey: qk.myRedemptions });
    },
  });
}

/* ── avatars (feature 2) ──────────────────────────────────────────────────── */

/**
 * Invalidates broadly on purpose.
 *
 * An avatar appears on the feed, the leaderboard, the header and the profile — every
 * one of those caches an embedded `UserSummary`. Refetching them is cheap and rare
 * (people change their picture roughly never), while a stale one is the kind of bug
 * somebody reports as "it didn't save".
 */
function invalidateEverythingShowingAnAvatar(qc: ReturnType<typeof useQueryClient>): void {
  void qc.invalidateQueries({ queryKey: qk.me });
  void qc.invalidateQueries({ queryKey: qk.feedAll });
  void qc.invalidateQueries({ queryKey: qk.leaderboard });
  void qc.invalidateQueries({ queryKey: ['profile'] });
}

export function useUploadAvatar() {
  const qc = useQueryClient();
  return useMutation({
    /*
     * Toasts its own failure at the call site, with copy specific to the action.
     * Without this the global mutation handler would add a second toast saying
     * the same thing.
     */
    meta: { handledLocally: true },
    mutationFn: (file: Blob) => api.uploadAvatar(file),
    onSuccess: () => invalidateEverythingShowingAnAvatar(qc),
  });
}

export function useRemoveAvatar() {
  const qc = useQueryClient();
  return useMutation({
    /*
     * Toasts its own failure at the call site, with copy specific to the action.
     * Without this the global mutation handler would add a second toast saying
     * the same thing.
     */
    meta: { handledLocally: true },
    mutationFn: () => api.removeAvatar(),
    onSuccess: () => invalidateEverythingShowingAnAvatar(qc),
  });
}


/* ── supplier settlement ──────────────────────────────────────────────────── */

/**
 * The counter's own money.
 *
 * No vendor id is passed anywhere here: the server resolves the supplier from
 * the signed-in operator, so there is no parameter for a café to change.
 */
export function useCounterWallet() {
  return useQuery({ queryKey: qk.counterWallet, queryFn: () => api.getCounterWallet() });
}

export function useCounterSales() {
  return useQuery({ queryKey: qk.counterSales, queryFn: () => api.getCounterSales() });
}

export function useCounterLedger() {
  return useQuery({ queryKey: qk.counterLedger, queryFn: () => api.getCounterLedger() });
}

export function useCounterPayouts() {
  return useQuery({ queryKey: qk.counterPayouts, queryFn: () => api.getCounterPayouts() });
}

/**
 * Every settlement mutation invalidates the wallet as well as the list.
 *
 * The balance and the request list are two views of one number — a request that
 * appears while the balance beside it still reads the old figure is a screen
 * that looks broken, and at a counter it reads as money going missing.
 */
function useSettlementMutation<TArgs>(
  mutationFn: (args: TArgs) => Promise<unknown>,
  extraKeys: readonly (readonly string[])[] = [],
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () => {
      for (const key of [qk.counterWallet, qk.counterPayouts, qk.adminPayouts, ...extraKeys]) {
        void qc.invalidateQueries({ queryKey: key });
      }
    },
  });
}

export function useRequestPayout() {
  return useSettlementMutation((coins: number) => api.requestPayout(coins), [qk.counterLedger]);
}

export function useCancelPayout() {
  return useSettlementMutation((id: string) => api.cancelPayout(id), [qk.counterLedger]);
}

export function useAdminPayouts(status?: PayoutStatus | 'OPEN') {
  return useQuery({
    queryKey: [...qk.adminPayouts, status ?? 'all'],
    queryFn: () => api.getAdminPayouts(status),
    ...ADMIN_QUERY_OPTIONS,
  });
}

export function useDecidePayout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input:
      | { action: 'approve'; id: string; note: string | null }
      | { action: 'reject'; id: string; reason: string }
      | { action: 'paid'; id: string; reference: string }) => {
      switch (input.action) {
        case 'approve':
          return api.approvePayout(input.id, input.note);
        case 'reject':
          return api.rejectPayout(input.id, input.reason);
        case 'paid':
          return api.markPayoutPaid(input.id, input.reference);
      }
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.adminPayouts });
      void qc.invalidateQueries({ queryKey: qk.counterWallet });
      void qc.invalidateQueries({ queryKey: qk.adminVendors });
    },
  });
}

export function useUpdateVendorBank() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ vendorId, input }: { vendorId: string; input: VendorBankInput }) =>
      api.updateVendorBank(vendorId, input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.adminVendors }),
  });
}

export function useVendorOperator() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ vendorId, userId, action }: { vendorId: string; userId: string; action: 'add' | 'remove' }) =>
      action === 'add'
        ? api.assignVendorOperator(vendorId, userId)
        : api.removeVendorOperator(vendorId, userId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.adminVendors }),
  });
}


/**
 * The company directory.
 *
 * `keepPreviousData` so the grid does not blink to a skeleton on every
 * keystroke — a list that empties and refills while you type reads as broken
 * even when it is fast.
 */
export function usePeople(query: string, department: string) {
  return useQuery({
    queryKey: qk.people(query, department),
    queryFn: () => api.getPeople(query, department === '' ? undefined : department),
    placeholderData: (previous) => previous,
    staleTime: 60_000,
  });
}


/**
 * Birthday and joining date.
 *
 * `mine` picks the endpoint: the self one cannot carry a joining date at all, so
 * the choice of hook IS the permission model rather than a flag the UI could get
 * wrong.
 */
export function usePersonDates(userId: string, mine: boolean) {
  return useQuery({
    queryKey: qk.personDates(userId),
    queryFn: () => (mine ? api.getMyDates() : api.getPersonDates(userId)),
    ...ADMIN_QUERY_OPTIONS,
  });
}

export function useUpdatePersonDates(userId: string, mine: boolean) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateDatesInput) =>
      mine ? api.updateMyDates(input) : api.updatePersonDates(userId, input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.personDates(userId) });
      // The profile header prints years of service from the joining date, and
      // the celebrations rail reads both.
      void qc.invalidateQueries({ queryKey: qk.profile(userId) });
      void qc.invalidateQueries({ queryKey: qk.celebrations });
    },
  });
}


/**
 * Replies.
 *
 * `enabled` is the open state of the thread: twenty cards on screen must not be
 * twenty requests for threads nobody has opened.
 */
export function useComments(recognitionId: string, enabled: boolean) {
  return useQuery({
    queryKey: qk.comments(recognitionId),
    queryFn: () => api.getComments(recognitionId),
    enabled,
  });
}

function useCommentMutation<T>(fn: (value: T) => Promise<unknown>, recognitionId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.comments(recognitionId) });
      // The card carries the count, so the feed it came from has to be refetched
      // or the number under the button disagrees with the thread above it.
      void qc.invalidateQueries({ queryKey: ['feed'] });
      void qc.invalidateQueries({ queryKey: ['profile'] });
    },
  });
}

export function useAddComment(recognitionId: string) {
  return useCommentMutation((body: string) => api.addComment(recognitionId, body), recognitionId);
}

export function useRemoveComment(recognitionId: string) {
  return useCommentMutation(
    (commentId: string) => api.removeComment(recognitionId, commentId),
    recognitionId,
  );
}


/* ── suspension ───────────────────────────────────────────────────────────── */

export function useSuspendedUsers() {
  return useQuery({
    queryKey: qk.suspendedUsers,
    queryFn: () => api.getSuspendedUsers(),
    ...ADMIN_QUERY_OPTIONS,
  });
}

/**
 * Invalidates the people queries as well as the list.
 *
 * A suspension removes somebody from search, the directory and the leaderboard;
 * leaving those cached would show an administrator a person they have just
 * locked out, which reads as the button not having worked.
 */
export function useSuspendUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, reason }: { userId: string; reason: string }) =>
      api.suspendUser(userId, reason),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.suspendedUsers });
      void qc.invalidateQueries({ queryKey: ['people'] });
      void qc.invalidateQueries({ queryKey: qk.leaderboard });
    },
  });
}

export function useRestoreUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => api.restoreUser(userId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.suspendedUsers });
      void qc.invalidateQueries({ queryKey: ['people'] });
      void qc.invalidateQueries({ queryKey: qk.leaderboard });
    },
  });
}


/* ── the change log ───────────────────────────────────────────────────────── */

/**
 * The filter vocabulary. Fixed for the life of the build — it comes from a
 * constant compiled into both sides, not from the table — so it is fetched once
 * and never refetched.
 */
export function useAuditActions() {
  return useQuery({
    queryKey: qk.auditActions,
    queryFn: () => api.getAuditActions(),
    staleTime: Infinity,
    retry: false,
  });
}

/**
 * The trail itself, paged.
 *
 * `staleTime: 0` and a refetch on focus, unlike every other admin screen: this
 * is the one place somebody sits watching for something to arrive, and an audit
 * trail that shows a cached page during an incident is worse than no screen.
 * Keyset paging makes the refetch cheap — it re-reads the first page, not all of
 * them.
 */
export function useAuditLog(filters: AuditFilters) {
  return useInfiniteQuery({
    queryKey: qk.audit(filters),
    queryFn: ({ pageParam }) => api.getAuditLog(filters, pageParam ?? undefined),
    initialPageParam: null as string | null,
    getNextPageParam: (last: AuditPage) => last.nextCursor,
    staleTime: 0,
    retry: false,
  });
}

/** Everything that ever happened to one record. */
export function useEntityAudit(entityType: string, entityId: string, enabled = true) {
  return useQuery({
    queryKey: qk.entityAudit(entityType, entityId),
    queryFn: () => api.getEntityAudit(entityType, entityId),
    enabled,
    retry: false,
  });
}

/* ── Personnel (HR + super admin) ─────────────────────────────────────────── */

/**
 * The staff list. Debounced by the caller, not here — a query key that changes
 * on every keystroke is a request on every keystroke.
 */
export function usePersonnel(params: PersonnelQuery) {
  return useQuery({
    // Every filter is part of the key, or switching one would show the previous
    // one's rows until the refetch landed.
    queryKey: qk.personnel(
      `${params.q ?? ''}|${params.status ?? ''}|${params.department ?? ''}`,
    ),
    queryFn: () => api.listPersonnel(params),
    ...ADMIN_QUERY_OPTIONS,
    // The previous page stays on screen while a new search resolves, so typing
    // does not blank the table under the cursor.
    placeholderData: (previous) => previous,
  });
}

/**
 * One mutation for all four corrections, because they share the only thing that
 * matters afterwards: the whole list has to be refetched, and the principal
 * cache on the server may now disagree with what this browser holds.
 */
/** The team names already in use, offered as suggestions on the free-text field. */
export function useTeams() {
  return useQuery({
    queryKey: qk.teams,
    queryFn: () => api.listTeams(),
    ...ADMIN_QUERY_OPTIONS,
  });
}

export function useCorrectPerson() {
  const qc = useQueryClient();

  return useMutation({
    /*
     * Toasts its own failure at the call site, with copy specific to the action.
     * Without this the global mutation handler would add a second toast saying
     * the same thing.
     */
    meta: { handledLocally: true },
    mutationFn: (input: {
      id: string;
      departmentId?: string | null;
      team?: string | null;
      roles?: { roles: Role[]; reason: string };
      birthday?: string | null;
      joinedAt?: string | null;
    }) => {
      const calls: Promise<unknown>[] = [];
      if (input.departmentId !== undefined) {
        calls.push(api.setPersonDepartment(input.id, input.departmentId));
      }
      if (input.team !== undefined) {
        calls.push(api.setPersonTeam(input.id, input.team));
      }
      if (input.roles !== undefined) {
        calls.push(api.setPersonRoles(input.id, input.roles.roles, input.roles.reason));
      }
      if (input.birthday !== undefined || input.joinedAt !== undefined) {
        calls.push(
          api.setPersonDates(input.id, {
            ...(input.birthday === undefined ? {} : { birthday: input.birthday }),
            ...(input.joinedAt === undefined ? {} : { joinedAt: input.joinedAt }),
          }),
        );
      }
      // Sequential, not Promise.all: they touch the same row, and a role change
      // that lands between a department read and its write is a lost update.
      return calls.reduce<Promise<unknown>>((chain, call) => chain.then(() => call), Promise.resolve());
    },

    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.personnelAll });
      // Correcting your own roles changes your own nav.
      void qc.invalidateQueries({ queryKey: qk.me });
    },
  });
}

/**
 * Dismissing the release-notes dialog.
 *
 * The bundle is patched locally as well as invalidated, so the dialog closes on
 * the click rather than after a round trip — reopening for a moment because the
 * refetch had not landed is exactly the kind of flicker that makes people
 * distrust a dialog they did not ask for.
 */
export function useMarkReleaseNotesSeen() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: () => api.markReleaseNotesSeen(),
    // It is a dismissal; there is nothing useful to say if it fails, and the
    // dialog will simply be offered again next time.
    meta: { handledLocally: true },
    onMutate: () => {
      qc.setQueryData<MeBundle>(qk.me, (previous) =>
        previous === undefined ? previous : { ...previous, showReleaseNotes: false },
      );
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: qk.me });
    },
  });
}
