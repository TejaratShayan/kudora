/**
 * Loading the authenticated principal for a request.
 *
 * The guard could trust the roles inside the access token — they are signed by us,
 * so they are not "client-supplied" in the literal sense. It does not, for two
 * reasons that matter operationally:
 *
 *   1. Revocation latency. A token minted before a demotion stays valid for its full
 *      15 minutes. For SUPER_ADMIN and CAFE_OPERATOR that window is unacceptable:
 *      "we removed their access" has to mean now, not within a quarter of an hour.
 *   2. Deactivation. The nightly sync soft-deactivates leavers. A leaver holding a
 *      live access token must stop being able to spend their earned balance the
 *      moment the sync runs.
 *
 * The cost is one indexed primary-key lookup per request, cut further by a short
 * cache. The cache is invalidated explicitly on every role change, so the TTL only
 * matters for changes made outside the API.
 *
 * ── The cache is process-local, and that is a deliberate trade ────────────────
 *
 * It used to be Redis, shared by every replica, so `invalidate()` was global and
 * instant. In one process a Map is the same thing; across several, a demotion is
 * visible immediately on the replica that performed it and within the TTL
 * everywhere else. That is why the TTL is short and why it is measured in
 * seconds rather than minutes — it is now a revocation bound, not just a
 * freshness hint. SettingsService already made the same trade for the same
 * reason (see its `TTL_MS`).
 *
 * If Kudora ever runs enough replicas for those few seconds to matter, the fix is
 * Postgres LISTEN/NOTIFY on a `principal-invalidated` channel, not a second data
 * store: one dedicated connection, and invalidation is global again.
 */
import { Injectable } from '@nestjs/common';

import { AppException } from '../common/errors.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RoleResolverService } from './role-resolver.service.js';
import type { AuthenticatedUser } from '../contracts/auth.contracts.js';

/** Short enough that an out-of-band change is visible quickly; long enough to help. */
const PRINCIPAL_CACHE_TTL_MS = 20_000;

/**
 * Bounded so a directory the size of a large company cannot turn a cache into a
 * memory leak. Eviction is oldest-inserted-first, which for a request-driven
 * cache of ~72 people will effectively never fire.
 */
const PRINCIPAL_CACHE_MAX_ENTRIES = 2_000;

export interface Principal {
  readonly user: AuthenticatedUser;
  /** Refresh-token family, so a single session can be logged out precisely. */
  readonly sessionId: string;
  /** The admin behind an impersonated session, if any. */
  readonly impersonatorId: string | null;
}

@Injectable()
export class PrincipalService {
  private readonly cache = new Map<string, { user: AuthenticatedUser; expiresAt: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly roles: RoleResolverService,
  ) {}

  /**
   * Deliberately still returns a promise. Invalidation used to be a network round
   * trip and becomes one again the day this is LISTEN/NOTIFY; keeping the shape
   * spares every call site a rewrite for an implementation detail.
   */
  invalidate(userId: string): Promise<void> {
    this.cache.delete(userId);
    return Promise.resolve();
  }

  /**
   * Loads a user and their effective roles.
   *
   * Throws rather than returning null for a disabled or missing account: every
   * caller is a guard, and there is no request in the system that a deactivated user
   * is allowed to make.
   */
  async load(userId: string): Promise<AuthenticatedUser> {
    const cached = this.cache.get(userId);
    if (cached !== undefined && cached.expiresAt > Date.now()) {
      if (!cached.user.isActive) throw new AppException('ACCOUNT_DISABLED', 'This account is deactivated.');
      return cached.user;
    }

    const row = await this.prisma.db.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        samAccountName: true,
        displayName: true,
        email: true,
        title: true,
        departmentId: true,
        avatarUrl: true,
        hasDirectoryPhoto: true,
        locale: true,
        timezone: true,
        roles: true,
        isActive: true,
        suspendedAt: true,
        dept: { select: { slug: true } },
      },
    });

    if (row === null) {
      // The token verified, so it was minted by us — the user has since been hard
      // deleted, which should not happen (we soft-deactivate). Treat as unknown.
      throw new AppException('ACCOUNT_UNKNOWN', 'This account no longer exists.');
    }
    /*
     * A suspension has to bite HERE, not only at login.
     *
     * Access tokens live fifteen minutes and are verified without touching the
     * database; this is the one place every authenticated request reloads the
     * person. Checking only at sign-in would leave somebody suspended for cause
     * with a working session until their token expired — and the refresh that
     * followed would have been the first thing to notice.
     *
     * The process-local cache is invalidated on suspension for the same reason,
     * so the window is the cache TTL rather than the token lifetime.
     */
    if (!row.isActive || row.suspendedAt !== null) {
      throw new AppException('ACCOUNT_DISABLED', 'This account is deactivated.');
    }

    const effective = await this.roles.effectiveRoles({
      userId: row.id,
      persistedRoles: row.roles,
    });

    const user: AuthenticatedUser = {
      id: row.id,
      samAccountName: row.samAccountName,
      displayName: row.displayName,
      email: row.email,
      title: row.title,
      departmentId: row.departmentId,
      departmentSlug: row.dept?.slug ?? null,
      avatarUrl: row.avatarUrl,
      hasDirectoryPhoto: row.hasDirectoryPhoto,
      locale: row.locale,
      timezone: row.timezone,
      roles: effective,
      isActive: row.isActive,
    };

    this.remember(userId, user);
    return user;
  }

  private remember(userId: string, user: AuthenticatedUser): void {
    if (this.cache.size >= PRINCIPAL_CACHE_MAX_ENTRIES) {
      const oldest = this.cache.keys().next();
      if (!oldest.done) this.cache.delete(oldest.value);
    }
    this.cache.set(userId, { user, expiresAt: Date.now() + PRINCIPAL_CACHE_TTL_MS });
  }
}
