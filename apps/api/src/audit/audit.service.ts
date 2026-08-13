/**
 * The audit trail (§9).
 *
 * Every authentication event is recorded with IP and user agent: successful login,
 * failed login, token refresh, refresh-token replay, logout, role change and
 * impersonation. These are the events you need during an incident, and they are
 * exactly the events nobody adds afterwards because by then the trail is missing.
 *
 * `AuditLog.actorId` is nullable on purpose: a failed login has no authenticated
 * actor, and the username that was attempted may not correspond to any local user
 * at all. That attempt still has to be recorded — a burst of failures against
 * non-existent accounts is the signal, not the noise.
 */
import { Injectable, Logger } from '@nestjs/common';
import type { Request } from 'express';

import { PrismaService } from '../prisma/prisma.service.js';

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
  csrfRejected: 'auth.csrf.rejected',
  rolesChanged: 'auth.roles.changed',
  roleMappingChanged: 'admin.role_mapping.changed',
  roleOverrideGranted: 'admin.role_override.granted',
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
  surveyStatusChanged: 'admin.survey.status_changed',
  surveyScored: 'admin.survey.scored',
  tagCreated: 'admin.tag.created',
  tagChanged: 'admin.tag.changed',
  tagDeactivated: 'admin.tag.deactivated',
  /**
   * Both dates pay Kudos — an anniversary award and the prorated first
   * allowance — so a correction to either is a money event, not an edit.
   */
  commentPosted: 'recognition.comment.posted',
  commentRemoved: 'recognition.comment.removed',
  personDatesChanged: 'people.dates.changed',
  /** Suspension is an access decision, so both directions are recorded. */
  userSuspended: 'admin.user.suspended',
  userRestored: 'admin.user.restored',
  userJoined: 'directory.user.joined',
  userDeactivated: 'directory.user.deactivated',
  userReactivated: 'directory.user.reactivated',
} as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS];

export interface RequestFingerprint {
  readonly ip: string | null;
  readonly userAgent: string | null;
}

export interface AuditEvent {
  readonly action: AuditAction;
  readonly entityType: string;
  readonly entityId?: string | null;
  readonly actorId?: string | null;
  /** Set when the action was performed while impersonating someone else (§6.2). */
  readonly onBehalfOfId?: string | null;
  readonly before?: unknown;
  readonly after?: unknown;
  readonly fingerprint?: RequestFingerprint;
}

/**
 * `req.ip` already honours Express's trust-proxy setting, which main.ts configures
 * from the deployment. Falling back to the socket address keeps the field populated
 * behind a proxy that strips headers, and truncating the user agent stops a hostile
 * client from writing a megabyte into the audit table on every failed login.
 */
export function fingerprintOf(request: Request): RequestFingerprint {
  const userAgent = request.get('user-agent');
  return {
    ip: request.ip ?? request.socket.remoteAddress ?? null,
    userAgent: userAgent === undefined ? null : userAgent.slice(0, 512),
  };
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Records an event.
   *
   * Never throws. A failed audit insert must not turn a successful login into a
   * 500 — the user would retry, generating more traffic and no more evidence. The
   * failure is logged at error level so the gap is visible in the log even when it
   * is invisible in the table.
   */
  async record(event: AuditEvent): Promise<void> {
    try {
      await this.prisma.db.auditLog.create({
        data: {
          action: event.action,
          entityType: event.entityType,
          entityId: event.entityId ?? null,
          actorId: event.actorId ?? null,
          onBehalfOfId: event.onBehalfOfId ?? null,
          // Prisma's Json input type is a recursive union that `unknown` cannot
          // satisfy structurally. The value is serialised by the driver either way;
          // the cast buys the caller an `unknown` parameter instead of forcing every
          // call site to build a Prisma.InputJsonValue by hand.
          before: (event.before ?? null) as never,
          after: (event.after ?? null) as never,
          ip: event.fingerprint?.ip ?? null,
          userAgent: event.fingerprint?.userAgent ?? null,
        },
      });
    } catch (error) {
      this.logger.error({ err: error, action: event.action }, 'Failed to write audit log entry');
    }
  }
}
