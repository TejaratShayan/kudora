/**
 * Every action the audit trail can record.
 *
 * ── Why this lives in the shared package ─────────────────────────────────────
 *
 * Three places need the same list and they need to agree: the API writes these
 * strings, the API serves them as the change log's filter vocabulary, and the
 * web has to translate each one into a sentence a person can read. Kept as three
 * copies, the failure is silent and specific — an action gets added, the trail
 * records it, and the change log shows a raw `admin.reward.stock_adjusted` to
 * whoever is trying to work out what happened. `audit-labels.test.ts` asserts
 * every action here has a translation in both languages, which only works
 * because there is one list to assert against.
 *
 * ── The naming rule ──────────────────────────────────────────────────────────
 *
 * `subsystem.noun.verb`, past tense, and the first segment is a real grouping:
 * the change log filters on `auth.` or `admin.` as a prefix, so a misfiled
 * action disappears from the filter somebody would look for it under.
 */
export const AUDIT_ACTIONS = {
  loginSucceeded: 'auth.login.succeeded',
  loginFailed: 'auth.login.failed',
  loginRateLimited: 'auth.login.rate_limited',
  loginDisabledAccount: 'auth.login.disabled_account',
  devBypassLogin: 'auth.login.dev_bypass',
  tokenRefreshed: 'auth.token.refreshed',
  tokenReplayDetected: 'auth.token.replay_detected',
  tokenFamilyRevoked: 'auth.token.family_revoked',
  logout: 'auth.logout',
  rolesChanged: 'auth.roles.changed',
  roleMappingChanged: 'admin.role_mapping.changed',
  roleOverrideGranted: 'admin.role_override.granted',
  /**
   * A department CORRECTION, not a transfer. Sync rewrites `departmentId` from
   * AD on every login, so this records the override that outlives it — and the
   * `before`/`after` carry the directory value alongside, because "HR moved them
   * to Finance" and "AD has said Finance all along" look identical otherwise.
   */
  personDepartmentChanged: 'admin.person.department_changed',
  /** Local only — there is no directory value to record alongside. */
  personTeamChanged: 'admin.person.team_changed',
  roleOverrideRevoked: 'admin.role_override.revoked',
  impersonationStarted: 'auth.impersonation.started',
  directorySyncStarted: 'directory.sync.started',
  directorySyncFinished: 'directory.sync.finished',
  directorySyncAborted: 'directory.sync.aborted',
  /**
   * Feature 3. Every one of these changes a business rule for everybody at once, so
   * `before` and `after` are always recorded — "the allowance changed in March" is
   * useless six months later without the two numbers and the name attached.
   */
  settingChanged: 'admin.setting.changed',
  allowanceRuleChanged: 'admin.allowance_rule.changed',
  allowanceRuleDeleted: 'admin.allowance_rule.deleted',
  /** A period opened and everybody granted. The one event that creates money. */
  periodOpened: 'admin.period.opened',
  allowanceOverrideSet: 'admin.allowance_override.set',
  allowanceOverrideCleared: 'admin.allowance_override.cleared',
  /** Feature 1 — suppliers. `retired` and `deleted` are genuinely different events. */
  vendorChanged: 'admin.vendor.changed',
  vendorRetired: 'admin.vendor.retired',
  vendorDeleted: 'admin.vendor.deleted',
  vendorRewardsAssigned: 'admin.vendor.rewards_assigned',
  /** Feature 5 — the catalogue. Stock is separate: it moves far more often. */
  rewardCreated: 'admin.reward.created',
  rewardChanged: 'admin.reward.changed',
  rewardRetired: 'admin.reward.retired',
  rewardStockAdjusted: 'admin.reward.stock_adjusted',
  /** Feature 6 — the redemption lifecycle. Every one of these moves or frees coins. */
  redemptionApproved: 'admin.redemption.approved',
  redemptionRejected: 'admin.redemption.rejected',
  redemptionFulfilled: 'admin.redemption.fulfilled',
  redemptionCancelled: 'redemption.cancelled_by_user',
  redemptionExported: 'admin.redemption.exported',
  voucherBurned: 'cafe.voucher.burned',
  /**
   * Supplier settlement. These are the only events in the product that end with
   * real money leaving a bank account, so every one of them is recorded — the
   * request, the decision, the transfer, and any manual correction.
   */
  payoutRequested: 'settlement.payout.requested',
  payoutCancelled: 'settlement.payout.cancelled',
  payoutApproved: 'settlement.payout.approved',
  payoutRejected: 'settlement.payout.rejected',
  payoutPaid: 'settlement.payout.paid',
  payoutAdjusted: 'settlement.vendor.adjusted',
  vendorBankChanged: 'admin.vendor.bank_changed',
  vendorOperatorAssigned: 'admin.vendor.operator_assigned',
  vendorOperatorRemoved: 'admin.vendor.operator_removed',
  /** Feature 9 — surveys. Scoring is the event that awards badges and can pay Kudos. */
  surveyCreated: 'admin.survey.created',
  surveyUpdated: 'admin.survey.updated',
  surveyStatusChanged: 'admin.survey.status_changed',
  surveyScored: 'admin.survey.scored',
  /**
   * The send limits were cleared by hand. Not a settings change — the numbers are
   * untouched — but it lets everybody send again inside a window the rules had
   * closed, so it belongs in the trail with a name and a time on it.
   */
  recognitionLimitsReset: 'admin.recognition.limits_reset',
  tagCreated: 'admin.tag.created',
  tagChanged: 'admin.tag.changed',
  tagDeactivated: 'admin.tag.deactivated',
  commentPosted: 'recognition.comment.posted',
  commentRemoved: 'recognition.comment.removed',
  /**
   * Both dates pay Kudos — an anniversary award and the prorated first
   * allowance — so a correction to either is a money event, not an edit.
   */
  personDatesChanged: 'people.dates.changed',
  /** Suspension is an access decision, so both directions are recorded. */
  userSuspended: 'admin.user.suspended',
  userRestored: 'admin.user.restored',
  userJoined: 'directory.user.joined',
  userDeactivated: 'directory.user.deactivated',
  userReactivated: 'directory.user.reactivated',
} as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS];

/** The list, for anything that iterates rather than names one. */
export const AUDIT_ACTION_LIST: readonly AuditAction[] = Object.values(AUDIT_ACTIONS);
