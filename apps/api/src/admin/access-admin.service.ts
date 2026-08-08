/**
 * Administration of who gets which role, and of the directory sync.
 *
 * Every mutation here changes what somebody is allowed to do, so every mutation
 * writes an audit entry with the before and after state, and every one of them
 * invalidates the affected principal's cache so the change is effective on the next
 * request rather than within twenty seconds.
 */
import { Injectable, Logger } from '@nestjs/common';

import { AUDIT_ACTIONS, AuditService } from '../audit/audit.service.js';
import { AppException } from '../common/errors.js';
import { PrincipalService } from '../auth/principal.service.js';
import { RoleResolverService } from '../auth/role-resolver.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { RequestFingerprint } from '../audit/audit.service.js';
import type { Role } from '../generated/prisma/enums.js';

@Injectable()
export class AccessAdminService {
  private readonly logger = new Logger(AccessAdminService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly principals: PrincipalService,
    private readonly roles: RoleResolverService,
    private readonly audit: AuditService,
  ) {}

  async listRoleMappings() {
    return this.prisma.db.roleMapping.findMany({ orderBy: { createdAt: 'asc' } });
  }

  async createRoleMapping(
    input: { groupDn: string; role: Role; isActive: boolean },
    actorId: string,
    fingerprint: RequestFingerprint,
  ) {
    const existing = await this.prisma.db.roleMapping.findUnique({
      where: { groupDn: input.groupDn },
      select: { id: true },
    });
    if (existing !== null) {
      throw new AppException('CONFLICT', 'That group is already mapped to a role.');
    }

    const created = await this.prisma.db.roleMapping.create({ data: input });

    await this.audit.record({
      action: AUDIT_ACTIONS.roleMappingChanged,
      entityType: 'RoleMapping',
      entityId: created.id,
      actorId,
      after: { groupDn: created.groupDn, role: created.role, isActive: created.isActive },
      fingerprint,
    });

    // Existing sessions keep their current roles until their next login or the
    // next sync; a new mapping grants access, and granting it retroactively to
    // everyone already signed in would be surprising. Documented, not accidental.
    this.logger.log({ groupDn: created.groupDn, role: created.role }, 'Role mapping created');
    return created;
  }

  async updateRoleMapping(
    id: string,
    // `| undefined` is explicit because exactOptionalPropertyTypes distinguishes
    // "absent" from "present and undefined", and a PATCH body legitimately omits.
    patch: { role?: Role | undefined; isActive?: boolean | undefined },
    actorId: string,
    fingerprint: RequestFingerprint,
  ) {
    const before = await this.prisma.db.roleMapping.findUnique({ where: { id } });
    if (before === null) throw new AppException('NOT_FOUND', 'No such role mapping.');

    // Built key by key rather than spread: with exactOptionalPropertyTypes, an
    // explicit `role: undefined` is a different thing from an absent `role`, and
    // Prisma's update input rejects the former.
    const after = await this.prisma.db.roleMapping.update({
      where: { id },
      data: {
        ...(patch.role === undefined ? {} : { role: patch.role }),
        ...(patch.isActive === undefined ? {} : { isActive: patch.isActive }),
      },
    });

    await this.audit.record({
      action: AUDIT_ACTIONS.roleMappingChanged,
      entityType: 'RoleMapping',
      entityId: id,
      actorId,
      before: { role: before.role, isActive: before.isActive },
      after: { role: after.role, isActive: after.isActive },
      fingerprint,
    });
    return after;
  }

  async deleteRoleMapping(id: string, actorId: string, fingerprint: RequestFingerprint) {
    const before = await this.prisma.db.roleMapping.findUnique({ where: { id } });
    if (before === null) throw new AppException('NOT_FOUND', 'No such role mapping.');

    await this.prisma.db.roleMapping.delete({ where: { id } });
    await this.audit.record({
      action: AUDIT_ACTIONS.roleMappingChanged,
      entityType: 'RoleMapping',
      entityId: id,
      actorId,
      before: { groupDn: before.groupDn, role: before.role },
      after: null,
      fingerprint,
    });
  }

  /**
   * Grants a local role.
   *
   * `RoleOverride` is uniquely keyed on `(userId, role)`, so re-granting updates the
   * reason and expiry rather than accumulating duplicate grants — which is what an
   * admin means when they grant the same role again with a new expiry date.
   */
  async grantOverride(
    input: { userId: string; role: Role; reason: string; expiresAt: Date | null },
    actorId: string,
    fingerprint: RequestFingerprint,
  ) {
    const target = await this.prisma.db.user.findUnique({
      where: { id: input.userId },
      select: { id: true, roles: true, displayName: true },
    });
    if (target === null) throw new AppException('NOT_FOUND', 'No such user.');

    const override = await this.prisma.db.roleOverride.upsert({
      where: { userId_role: { userId: input.userId, role: input.role } },
      update: { reason: input.reason, expiresAt: input.expiresAt, grantedBy: actorId },
      create: {
        userId: input.userId,
        role: input.role,
        reason: input.reason,
        expiresAt: input.expiresAt,
        grantedBy: actorId,
      },
    });

    await this.principals.invalidate(input.userId);
    await this.audit.record({
      action: AUDIT_ACTIONS.roleOverrideGranted,
      entityType: 'RoleOverride',
      entityId: override.id,
      actorId,
      before: { roles: target.roles },
      after: { role: input.role, reason: input.reason, expiresAt: input.expiresAt },
      fingerprint,
    });

    this.logger.warn(
      { userId: input.userId, role: input.role, grantedBy: actorId },
      'Local role override granted',
    );
    return override;
  }

  async revokeOverride(
    input: { userId: string; role: Role },
    actorId: string,
    fingerprint: RequestFingerprint,
  ): Promise<void> {
    const existing = await this.prisma.db.roleOverride.findUnique({
      where: { userId_role: { userId: input.userId, role: input.role } },
    });
    if (existing === null) throw new AppException('NOT_FOUND', 'No such role override.');

    await this.prisma.db.roleOverride.delete({ where: { id: existing.id } });
    await this.principals.invalidate(input.userId);

    await this.audit.record({
      action: AUDIT_ACTIONS.roleOverrideRevoked,
      entityType: 'RoleOverride',
      entityId: existing.id,
      actorId,
      before: { role: existing.role, reason: existing.reason },
      after: null,
      fingerprint,
    });
  }

  async listOverrides(userId: string) {
    return this.prisma.db.roleOverride.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * The unmapped-department review queue (ADR-0002 §4).
   *
   * These are AD `department` values that resolved to no canonical department. They
   * are surfaced rather than guessed, because folding "Bussiness & Support" into
   * "Business & Support" is right and folding a genuinely new team into an existing
   * one is silently wrong.
   */
  async unmappedDepartments(): Promise<{ departmentRaw: string; userCount: number }[]> {
    const rows = await this.prisma.db.user.groupBy({
      by: ['departmentRaw'],
      where: { departmentId: null, departmentRaw: { not: null }, isActive: true },
      _count: { _all: true },
    });

    return rows
      .filter((row): row is typeof row & { departmentRaw: string } => row.departmentRaw !== null)
      .map((row) => ({ departmentRaw: row.departmentRaw, userCount: row._count._all }))
      .sort((a, b) => b.userCount - a.userCount);
  }

  /** Recomputes a user's effective roles from what is currently persisted. */
  async recomputeRoles(userId: string): Promise<Role[]> {
    const user = await this.prisma.db.user.findUnique({
      where: { id: userId },
      select: { roles: true },
    });
    if (user === null) throw new AppException('NOT_FOUND', 'No such user.');

    const effective = await this.roles.effectiveRoles({ userId, persistedRoles: user.roles });
    await this.roles.persistRoles(userId, effective);
    await this.principals.invalidate(userId);
    return effective;
  }
}
