/**
 * Turning directory group membership into Kudora roles.
 *
 * Two sources, both server-side, both admin-editable:
 *
 *   RoleMapping   AD group DN -> Role. The directory is the source of truth for
 *                 anything the directory already models (§3.3).
 *   RoleOverride  A local grant for a role that has no group behind it — the café
 *                 counter account, a temporary HR admin during a handover. Carries a
 *                 mandatory reason and an optional expiry, because a permanent
 *                 "temporary" grant is how privilege creep happens.
 *
 * EMPLOYEE is always included and never has to be granted: everyone who can
 * authenticate is an employee.
 *
 * A user's roles are never read from anything the client sent. The access token
 * carries no roles at all — see PrincipalService.
 */
import { Injectable, Logger } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service.js';
import { Role } from '../generated/prisma/enums.js';

/**
 * DN comparison is case-insensitive and whitespace-insensitive around separators.
 * AD returns `CN=Backend Developers,OU=Development,...` but an admin pasting a DN
 * into the panel may well type `cn=backend developers, ou=development, ...`, and a
 * role mapping that silently never matches is indistinguishable from one that was
 * never created.
 */
export function normaliseDn(dn: string): string {
  return dn
    .split(',')
    .map((part) => part.trim())
    .join(',')
    .toLowerCase();
}

@Injectable()
export class RoleResolverService {
  private readonly logger = new Logger(RoleResolverService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Roles implied by directory group membership.
   *
   * Note this reads only ACTIVE mappings: deactivating a mapping in the admin panel
   * takes effect on the next login and the next sync, without deleting the record
   * of what the mapping used to be.
   */
  async rolesFromGroups(groupDns: readonly string[]): Promise<Role[]> {
    if (groupDns.length === 0) return [];

    const mappings = await this.prisma.db.roleMapping.findMany({
      where: { isActive: true },
      select: { groupDn: true, role: true },
    });
    if (mappings.length === 0) return [];

    const memberOf = new Set(groupDns.map(normaliseDn));
    const roles = new Set<Role>();
    for (const mapping of mappings) {
      if (memberOf.has(normaliseDn(mapping.groupDn))) roles.add(mapping.role);
    }
    return [...roles];
  }

  /** Local grants that have not expired. An expired override is simply not returned. */
  async rolesFromOverrides(userId: string): Promise<Role[]> {
    const now = new Date();
    const overrides = await this.prisma.db.roleOverride.findMany({
      where: {
        userId,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      select: { role: true },
    });
    return overrides.map((o) => o.role);
  }

  /**
   * The complete effective role set for a user.
   *
   * `directoryRoles` comes from a fresh login or sync; on an ordinary request there
   * is no directory round trip, and the roles already persisted on the User row are
   * used instead. That is why the sync writes them back — it is the only thing that
   * keeps a role revocation in AD from waiting for the user's next login.
   */
  async effectiveRoles(input: {
    userId: string;
    persistedRoles: readonly Role[];
    directoryGroupDns?: readonly string[];
    /**
     * Whether the directory read above returned the WHOLE membership. False when
     * AD truncated `memberOf` into ranges (see readMemberOf in ldap.service).
     * A partial list is treated as no fresh read at all: it is a fine basis for
     * confirming a role and a terrible one for revoking one.
     */
    directoryGroupsComplete?: boolean;
  }): Promise<Role[]> {
    const roles = new Set<Role>([Role.EMPLOYEE]);

    /*
     * An INCOMPLETE membership read is demoted to "no fresh read".
     *
     * The replacement rule below is what makes an AD revocation actually take
     * effect, and it only holds if the group list is the whole truth. When AD
     * truncates `memberOf` the list is a prefix, and every group past the cut
     * looks exactly like a group the user was removed from — so a user in more
     * than MaxValRange groups would be stripped of every mapped role at login
     * and the demotion would be persisted. Falling back to the roles already on
     * the row delays a genuine revocation until a complete read; silently
     * revoking on a truncated one is not a trade worth making.
     */
    const truncated = input.directoryGroupDns !== undefined && input.directoryGroupsComplete === false;
    if (truncated) {
      this.logger.warn(
        { userId: input.userId, received: input.directoryGroupDns?.length ?? 0 },
        'Directory returned a truncated group membership; keeping persisted roles',
      );
    }

    if (input.directoryGroupDns === undefined || truncated) {
      // No fresh directory read (an ordinary request, or an admin recompute): the
      // roles already on the User row stand. They were written by the last login or
      // the last sync, both of which did have a directory read.
      for (const role of input.persistedRoles) roles.add(role);
    } else {
      // With a fresh read, group membership REPLACES the group-derived roles rather
      // than adding to them. Union-ing would mean removing someone from an AD group
      // never removes their role — a revocation that silently does nothing is worse
      // than one that fails loudly.
      for (const role of await this.rolesFromGroups(input.directoryGroupDns)) roles.add(role);
    }

    // Local grants are additive in both cases, and outlive a directory refresh by
    // design: they exist precisely for roles the directory does not model.
    for (const role of await this.rolesFromOverrides(input.userId)) roles.add(role);

    return [...roles];
  }

  /**
   * Persists a role change, returning whether anything actually changed so the
   * caller can decide whether an audit entry is warranted. Writing an audit row on
   * every login for "roles unchanged" would bury the one login where they did.
   */
  async persistRoles(userId: string, roles: readonly Role[]): Promise<{ changed: boolean; before: Role[] }> {
    const current = await this.prisma.db.user.findUnique({
      where: { id: userId },
      select: { roles: true },
    });
    const before = current?.roles ?? [];

    const sortedBefore = [...before].sort();
    const sortedAfter = [...new Set(roles)].sort();
    const changed =
      sortedBefore.length !== sortedAfter.length ||
      sortedBefore.some((role, index) => role !== sortedAfter[index]);

    if (changed) {
      await this.prisma.db.user.update({ where: { id: userId }, data: { roles: sortedAfter } });
      this.logger.log({ userId, before: sortedBefore, after: sortedAfter }, 'Roles updated');
    }

    return { changed, before: sortedBefore };
  }
}
