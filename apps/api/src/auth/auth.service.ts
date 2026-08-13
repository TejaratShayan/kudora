/**
 * Authentication against the real Active Directory, plus session lifecycle.
 *
 * All the policy lives here; the controller only moves cookies. The order of checks
 * in `login` is deliberate and each step is explained where it happens.
 */
import { randomUUID } from 'node:crypto';

import { Injectable, Logger } from '@nestjs/common';

import { AUDIT_ACTIONS, AuditService } from '../audit/audit.service.js';
import { AppException } from '../common/errors.js';
import { AppConfigService } from '../config/config.service.js';
import { UserProvisioningService } from '../directory/user-provisioning.service.js';
import { classifyEntry } from '../ldap/ad-classify.js';
import { normaliseLoginName } from '../ldap/ldap-filter.js';
import { LdapService } from '../ldap/ldap.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SETTING_KEYS, SettingsService } from '../settings/settings.service.js';
import { CsrfService } from './csrf.service.js';
import { PrincipalService } from './principal.service.js';
import { RateLimitService } from './rate-limit.service.js';
import { RoleResolverService } from './role-resolver.service.js';
import { TokenService } from './token.service.js';
import type { RequestFingerprint } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../contracts/auth.contracts.js';
import type { DirectoryUser } from '../ldap/ldap.types.js';

export interface SessionTokens {
  readonly accessToken: string;
  readonly expiresIn: number;
  readonly csrfToken: string;
  readonly refreshToken: string;
  readonly refreshExpiresAt: Date;
  readonly user: AuthenticatedUser;
}

const DEFAULT_LOGIN_MAX_ATTEMPTS = 10;
const DEFAULT_LOGIN_WINDOW_SECONDS = 300;

/**
 * Lower-cased, because AD treats `A.Alizadeh` and `a.alizadeh` as the same account
 * and a case-sensitive counter would hand an attacker a fresh budget per spelling.
 */
function loginKey(username: string): string {
  return `auth:login:${username.toLowerCase()}`;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly rateLimit: RateLimitService,
    private readonly settings: SettingsService,
    private readonly ldap: LdapService,
    private readonly provisioning: UserProvisioningService,
    private readonly roles: RoleResolverService,
    private readonly principals: PrincipalService,
    private readonly tokens: TokenService,
    private readonly csrf: CsrfService,
    private readonly audit: AuditService,
  ) {}

  // ───────────────────────────────────────────────────────────────────────────
  // Login
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * Password login against Active Directory.
   *
   * Every failure path returns the same INVALID_CREDENTIALS envelope. Distinguishing
   * "no such user" from "wrong password" turns the login endpoint into a directory
   * enumeration oracle, and this directory contains the whole company.
   */
  async login(
    username: string,
    password: string,
    fingerprint: RequestFingerprint,
  ): Promise<SessionTokens> {
    await this.enforceLoginRateLimit(username, fingerprint);

    const directoryUser = await this.ldap.findByUsername(username);
    if (directoryUser === null) {
      await this.recordFailure(username, fingerprint, 'not_found');
      throw this.invalidCredentials();
    }

    // Only real employees may hold an account. A service account or an Exchange
    // HealthMailbox that can bind must not be able to obtain a wallet, an allowance
    // and a leaderboard position — 68 of the 140 enabled entries are exactly that.
    const kind = classifyEntry({
      dn: directoryUser.distinguishedName,
      samAccountName: directoryUser.samAccountName,
      givenName: directoryUser.givenName,
      sn: directoryUser.surname,
    });
    if (kind !== 'employee') {
      this.logger.warn({ username, kind }, 'Rejected a non-employee directory entry at login');
      await this.recordFailure(username, fingerprint, `classified:${kind}`);
      throw this.invalidCredentials();
    }

    // Disabled accounts are present in AD with userAccountControl bit 2 set, not
    // absent. Checking this BEFORE the bind matters: a disabled account's bind fails
    // anyway, but AD reports it as invalid credentials, so without this check a
    // terminated employee's failed logins are indistinguishable from typos.
    if (directoryUser.isDisabled) {
      await this.audit.record({
        action: AUDIT_ACTIONS.loginDisabledAccount,
        entityType: 'User',
        entityId: null,
        after: { username, userAccountControl: directoryUser.userAccountControl },
        fingerprint,
      });
      throw this.invalidCredentials();
    }

    const bindIdentity = this.ldap.bindIdentityFor(directoryUser);
    const passwordOk = await this.ldap.verifyPassword(bindIdentity, password);
    if (!passwordOk) {
      await this.recordFailure(username, fingerprint, 'bad_password');
      throw this.invalidCredentials();
    }

    await this.clearLoginRateLimit(username);

    const userId = await this.syncPrincipalFromDirectory(directoryUser, fingerprint);
    const user = await this.principals.load(userId);

    const session = await this.startSession(user, fingerprint);

    await this.audit.record({
      action: AUDIT_ACTIONS.loginSucceeded,
      entityType: 'User',
      entityId: userId,
      actorId: userId,
      after: { method: 'ldap', roles: user.roles },
      fingerprint,
    });

    return session;
  }

  /**
   * Development bypass (§3.6): log in as any seeded user with no directory and no
   * password.
   *
   * Three independent locks, because one is not enough for a route whose entire
   * purpose is skipping authentication:
   *   1. `loadEnv` refuses to boot at all when NODE_ENV=production and
   *      DEV_AUTH_BYPASS=true.
   *   2. `AppConfigService.auth.devAuthBypass` ANDs the flag with
   *      `NODE_ENV !== 'production'`, so even a bypassed boot check cannot enable it.
   *   3. This method re-checks, and the controller re-checks before routing.
   *
   * It reports FEATURE_DISABLED as a 404 so the route is indistinguishable from one
   * that does not exist.
   */
  async devLogin(username: string, fingerprint: RequestFingerprint): Promise<SessionTokens> {
    if (!this.config.auth.devAuthBypass) {
      throw new AppException('FEATURE_DISABLED', 'Not found.');
    }

    // Same normalisation as the real login path, so `TEJARATSHAYAN\a.alizadeh` and
    // `a.alizadeh@tejaratshayan.com` behave identically in dev and production.
    const login = normaliseLoginName(username, {
      domain: this.config.ldap.domain,
      netbiosDomain: this.config.ldap.netbiosDomain,
    });

    const row = await this.prisma.db.user.findFirst({
      where: { samAccountName: { equals: login, mode: 'insensitive' } },
      select: { id: true, isActive: true, suspendedAt: true },
    });
    if (row === null) {
      throw new AppException('ACCOUNT_UNKNOWN', `No seeded user with sAMAccountName "${login}".`);
    }
    if (!row.isActive || row.suspendedAt !== null) {
      throw new AppException('ACCOUNT_DISABLED', 'That seeded user is deactivated.');
    }

    const user = await this.principals.load(row.id);
    const session = await this.startSession(user, fingerprint);

    // Logged loudly. If this ever appears in a production audit trail, it is an
    // incident, and it should be trivially greppable.
    this.logger.warn({ username }, 'DEV_AUTH_BYPASS login — no password was checked');
    await this.audit.record({
      action: AUDIT_ACTIONS.devBypassLogin,
      entityType: 'User',
      entityId: row.id,
      actorId: row.id,
      after: { method: 'dev_bypass' },
      fingerprint,
    });

    return session;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Session lifecycle
  // ───────────────────────────────────────────────────────────────────────────

  private async startSession(
    user: AuthenticatedUser,
    fingerprint: RequestFingerprint,
  ): Promise<SessionTokens> {
    const refresh = await this.tokens.issueRefreshToken({ userId: user.id, fingerprint });
    const accessToken = await this.tokens.signAccessToken({
      sub: user.id,
      sid: refresh.familyId,
      sam: user.samAccountName,
    });

    return {
      accessToken,
      expiresIn: this.tokens.accessTtlSeconds,
      csrfToken: this.csrf.issue(),
      refreshToken: refresh.token,
      refreshExpiresAt: refresh.expiresAt,
      user,
    };
  }

  /**
   * Rotating refresh.
   *
   * The replay branch is the important one. A token that exists but is already
   * revoked can only have been captured — the legitimate client discarded it the
   * moment it was rotated. We cannot tell the attacker's request from the victim's,
   * so the whole family dies and both are forced to log in again. Being logged out
   * once is a far smaller harm than an attacker holding a 30-day session.
   */
  async refresh(presentedToken: string | null, fingerprint: RequestFingerprint): Promise<SessionTokens> {
    if (presentedToken === null) {
      throw new AppException('UNAUTHENTICATED', 'No refresh token was presented.');
    }

    const stored = await this.tokens.findRefreshToken(presentedToken);
    if (stored === null) {
      await this.audit.record({
        action: AUDIT_ACTIONS.tokenReplayDetected,
        entityType: 'RefreshToken',
        after: { reason: 'unknown_token' },
        fingerprint,
      });
      throw new AppException('TOKEN_INVALID', 'That session is no longer valid.');
    }

    if (stored.revokedAt !== null) {
      const revoked = await this.tokens.revokeFamily(stored.familyId);
      await this.principals.invalidate(stored.userId);
      await this.audit.record({
        action: AUDIT_ACTIONS.tokenReplayDetected,
        entityType: 'RefreshToken',
        entityId: stored.id,
        actorId: stored.userId,
        after: { familyId: stored.familyId, familyTokensRevoked: revoked },
        fingerprint,
      });
      this.logger.warn(
        { userId: stored.userId, familyId: stored.familyId },
        'Refresh token replay detected; family revoked',
      );
      throw new AppException('TOKEN_REPLAYED', 'That session was revoked. Please sign in again.');
    }

    if (stored.expiresAt.getTime() <= Date.now()) {
      throw new AppException('TOKEN_EXPIRED', 'That session has expired. Please sign in again.');
    }

    // Loading the principal re-checks that the account is still active, so a leaver
    // deactivated by last night's sync cannot refresh their way through the day.
    const user = await this.principals.load(stored.userId);

    const rotated = await this.tokens.rotate({
      currentId: stored.id,
      userId: stored.userId,
      familyId: stored.familyId,
      fingerprint,
    });

    const accessToken = await this.tokens.signAccessToken({
      sub: user.id,
      sid: rotated.familyId,
      sam: user.samAccountName,
    });

    await this.audit.record({
      action: AUDIT_ACTIONS.tokenRefreshed,
      entityType: 'RefreshToken',
      entityId: rotated.id,
      actorId: user.id,
      fingerprint,
    });

    return {
      accessToken,
      expiresIn: this.tokens.accessTtlSeconds,
      csrfToken: this.csrf.issue(),
      refreshToken: rotated.token,
      refreshExpiresAt: rotated.expiresAt,
      user,
    };
  }

  /**
   * Logout revokes the whole family, not just the presented token: the family is one
   * device's session chain, and "log out" means that device is done.
   */
  async logout(presentedToken: string | null, fingerprint: RequestFingerprint): Promise<void> {
    if (presentedToken === null) return;

    const stored = await this.tokens.findRefreshToken(presentedToken);
    if (stored === null) return;

    await this.tokens.revokeFamily(stored.familyId);
    await this.principals.invalidate(stored.userId);
    await this.audit.record({
      action: AUDIT_ACTIONS.logout,
      entityType: 'RefreshToken',
      entityId: stored.id,
      actorId: stored.userId,
      after: { familyId: stored.familyId },
      fingerprint,
    });
  }

  /**
   * Impersonation (§6.2) — support staff seeing what a user sees.
   *
   * Deliberately weaker than a real session: an access token only, no refresh
   * cookie, so it dies in 15 minutes and cannot be extended. The token carries `obo`
   * (the real admin) and every subsequent audit entry records both identities, so
   * nothing done while impersonating is ever attributed solely to the user.
   */
  async impersonate(input: {
    adminId: string;
    targetUserId: string;
    reason: string;
    fingerprint: RequestFingerprint;
  }): Promise<{ accessToken: string; expiresIn: number; user: AuthenticatedUser }> {
    if (input.adminId === input.targetUserId) {
      throw new AppException('VALIDATION_FAILED', 'You are already yourself.');
    }

    const target = await this.principals.load(input.targetUserId);
    const accessToken = await this.tokens.signAccessToken({
      sub: target.id,
      sid: randomUUID(),
      sam: target.samAccountName,
      obo: input.adminId,
    });

    await this.audit.record({
      action: AUDIT_ACTIONS.impersonationStarted,
      entityType: 'User',
      entityId: target.id,
      actorId: input.adminId,
      onBehalfOfId: target.id,
      after: { reason: input.reason },
      fingerprint: input.fingerprint,
    });

    this.logger.warn(
      { adminId: input.adminId, targetUserId: target.id },
      'Impersonation session issued',
    );

    return { accessToken, expiresIn: this.tokens.accessTtlSeconds, user: target };
  }

  /** Who is really behind an impersonated session, for the UI's warning banner. */
  async describeImpersonator(
    impersonatorId: string | null,
  ): Promise<{ id: string; displayName: string } | null> {
    if (impersonatorId === null) return null;
    const admin = await this.prisma.db.user.findUnique({
      where: { id: impersonatorId },
      select: { id: true, displayName: true },
    });
    return admin ?? null;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Internals
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * Refreshes the local user from the directory entry we just read, including roles.
   *
   * Doing this at login rather than only nightly means a role granted in AD this
   * morning is effective the moment the person signs in, and one revoked this
   * morning is gone at their next sign-in rather than at 02:00 tomorrow.
   */
  private async syncPrincipalFromDirectory(
    directoryUser: DirectoryUser,
    fingerprint: RequestFingerprint,
  ): Promise<string> {
    const provisioned = await this.provisioning.provision(directoryUser);

    const persisted = await this.prisma.db.user.findUniqueOrThrow({
      where: { id: provisioned.userId },
      select: { roles: true },
    });

    const effective = await this.roles.effectiveRoles({
      userId: provisioned.userId,
      persistedRoles: persisted.roles,
      directoryGroupDns: directoryUser.memberOf,
    });

    const { changed, before } = await this.roles.persistRoles(provisioned.userId, effective);
    if (changed) {
      await this.audit.record({
        action: AUDIT_ACTIONS.rolesChanged,
        entityType: 'User',
        entityId: provisioned.userId,
        actorId: provisioned.userId,
        before: { roles: before },
        after: { roles: effective, source: 'directory_groups' },
        fingerprint,
      });
    }

    if (provisioned.created) {
      await this.audit.record({
        action: AUDIT_ACTIONS.userJoined,
        entityType: 'User',
        entityId: provisioned.userId,
        after: { proratedGrant: provisioned.proratedGrant, source: 'login' },
        fingerprint,
      });
    }

    await this.principals.invalidate(provisioned.userId);
    return provisioned.userId;
  }

  /**
   * Throttles credential checks.
   *
   * Keyed on the username, not the IP: everyone in this office shares an egress
   * address, so an IP-keyed limit would lock the whole company out the moment one
   * person fat-fingers their password. AD has its own lockout policy underneath;
   * this exists to stop us relaying a password-spray at it.
   *
   * The counter fails open when it cannot be taken — see RateLimitService.
   */
  private async enforceLoginRateLimit(
    username: string,
    fingerprint: RequestFingerprint,
  ): Promise<void> {
    const [max, windowSeconds] = await Promise.all([
      this.settings.getInt(SETTING_KEYS.loginMaxAttempts, DEFAULT_LOGIN_MAX_ATTEMPTS),
      this.settings.getInt(SETTING_KEYS.loginWindowSeconds, DEFAULT_LOGIN_WINDOW_SECONDS),
    ]);

    const count = await this.rateLimit.hit(loginKey(username), windowSeconds);

    if (count > max) {
      await this.audit.record({
        action: AUDIT_ACTIONS.loginRateLimited,
        entityType: 'User',
        after: { username, attempts: count, windowSeconds },
        fingerprint,
      });
      throw new AppException(
        'RATE_LIMITED',
        'Too many sign-in attempts. Try again in a few minutes.',
        { retryAfterSeconds: windowSeconds },
      );
    }
  }

  private async clearLoginRateLimit(username: string): Promise<void> {
    await this.rateLimit.reset(loginKey(username));
  }

  private async recordFailure(
    username: string,
    fingerprint: RequestFingerprint,
    reason: string,
  ): Promise<void> {
    await this.audit.record({
      action: AUDIT_ACTIONS.loginFailed,
      entityType: 'User',
      // No actorId: the attempted username may not correspond to any local user,
      // and that case is exactly the one worth being able to query for later.
      after: { username, reason },
      fingerprint,
    });
  }

  /** One envelope for every failure mode, so the endpoint leaks nothing. */
  private invalidCredentials(): AppException {
    return new AppException('INVALID_CREDENTIALS', 'That username or password is not correct.');
  }
}
