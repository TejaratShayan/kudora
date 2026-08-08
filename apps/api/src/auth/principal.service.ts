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
 * Redis cache. The cache is invalidated explicitly on every role change, so the TTL
 * only matters for changes made outside the API.
 */
import { Injectable } from '@nestjs/common';

import { AppException } from '../common/errors.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../redis/redis.service.js';
import { RoleResolverService } from './role-resolver.service.js';
import type { AuthenticatedUser, RoleName } from '../contracts/auth.contracts.js';

/** Short enough that an out-of-band change is visible quickly; long enough to help. */
const PRINCIPAL_CACHE_TTL_SECONDS = 20;

export interface Principal {
  readonly user: AuthenticatedUser;
  /** Refresh-token family, so a single session can be logged out precisely. */
  readonly sessionId: string;
  /** The admin behind an impersonated session, if any. */
  readonly impersonatorId: string | null;
}

@Injectable()
export class PrincipalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly roles: RoleResolverService,
  ) {}

  private cacheKey(userId: string): string {
    return `auth:principal:${userId}`;
  }

  async invalidate(userId: string): Promise<void> {
    await this.redis.del(this.cacheKey(userId));
  }

  /**
   * Loads a user and their effective roles.
   *
   * Throws rather than returning null for a disabled or missing account: every
   * caller is a guard, and there is no request in the system that a deactivated user
   * is allowed to make.
   */
  async load(userId: string): Promise<AuthenticatedUser> {
    const cached = await this.redis.getJson<AuthenticatedUser>(this.cacheKey(userId));
    if (cached !== null) {
      if (!cached.isActive) throw new AppException('ACCOUNT_DISABLED', 'This account is deactivated.');
      return cached;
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
        dept: { select: { slug: true } },
      },
    });

    if (row === null) {
      // The token verified, so it was minted by us — the user has since been hard
      // deleted, which should not happen (we soft-deactivate). Treat as unknown.
      throw new AppException('ACCOUNT_UNKNOWN', 'This account no longer exists.');
    }
    if (!row.isActive) {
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
      roles: effective as RoleName[],
      isActive: row.isActive,
    };

    await this.redis.setJson(this.cacheKey(userId), user, PRINCIPAL_CACHE_TTL_SECONDS);
    return user;
  }
}
