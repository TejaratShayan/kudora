/**
 * The whole staff list, and the four things an administrator may correct on it.
 *
 * Everybody in here came from Active Directory — this reads the `User` table,
 * which the directory sync and every login write into, so it is the directory as
 * Kudora last saw it. There is no live LDAP call: a screen that paged the DC on
 * every keystroke would be slow, would break when the DC is down, and would show
 * people who have never signed in and therefore have no id to edit against.
 *
 * ── Corrections, not edits ───────────────────────────────────────────────────
 *
 * None of the four fields is written back to the directory — Kudora binds with a
 * read-only account and could not if it wanted to. Each is stored as an OVERRIDE
 * beside the directory column, and effective value is `override ?? directory`.
 * That is not a style choice: `departmentId`, `roles` and both dates are rewritten
 * by user-provisioning on every single login, so anything written into the
 * directory column directly is gone the next morning at the latest.
 *
 * ── Who may do what ──────────────────────────────────────────────────────────
 *
 * HR_ADMIN and SUPER_ADMIN both reach this screen. They are NOT equivalent on
 * the role field, and the difference is the point:
 *
 *   HR_ADMIN     may grant EMPLOYEE, TEAM_LEAD and CAFE_OPERATOR.
 *   SUPER_ADMIN  may grant those, plus HR_ADMIN and SUPER_ADMIN.
 *
 * Without that split, "HR can edit roles" means any HR administrator can make
 * themselves SUPER_ADMIN in two clicks and then do anything at all — including
 * paying themselves. A role that can grant itself is not a role, it is an
 * unlocked door with a sign on it. The ladder is enforced server-side in
 * `assertMayGrant`; the web hides what it cannot grant, but hiding is decoration.
 */
import { Body, Controller, Get, Param, Patch, Query, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { AUDIT_ACTIONS } from '@kudora/shared';

import { AuditService, fingerprintOf } from '../audit/audit.service.js';
import { CurrentUser, Roles } from '../auth/auth.decorators.js';
import { AppException } from '../common/errors.js';
import { ApiZodBody } from '../common/openapi/zod-api.decorators.js';
import { PrincipalService } from '../auth/principal.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  SetPersonDepartmentDto,
  SetPersonRolesDto,
  SetPersonTeamDto,
} from '../contracts/people.contracts.js';
import type { Principal } from '../auth/principal.service.js';
import type { Role } from '../generated/prisma/enums.js';

/** What HR may hand out. Anything above this line needs SUPER_ADMIN. */
const HR_GRANTABLE: readonly Role[] = ['EMPLOYEE', 'TEAM_LEAD', 'CAFE_OPERATOR'];

const PERSON_SELECT = {
  id: true,
  samAccountName: true,
  displayName: true,
  employeeId: true,
  employmentStatus: true,
  email: true,
  title: true,
  avatarUrl: true,
  hasDirectoryPhoto: true,
  isActive: true,
  suspendedAt: true,
  roles: true,
  departmentId: true,
  departmentIdOverride: true,
  departmentRaw: true,
  team: true,
  dept: { select: { id: true, slug: true, name: true } },
  deptOverride: { select: { id: true, slug: true, name: true } },
  birthday: true,
  birthdayOverride: true,
  joinedAt: true,
  joinedAtOverride: true,
  lastSyncedAt: true,
  roleOverrides: { select: { role: true, reason: true, expiresAt: true } },
} as const;

@ApiTags('admin')
@Roles('HR_ADMIN', 'SUPER_ADMIN')
@Controller('admin/personnel')
export class PersonnelAdminController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly principals: PrincipalService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Everyone the directory has ever given us',
    description:
      'Includes inactive and suspended people — an administrator correcting a leaver’s joining date needs to find them. Keyset paged on id, which is uuidv7 and therefore already in join order.',
  })
  async list(
    @Query('q') q?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
    /**
     * `active` by default, which is a change: this route used to return leavers
     * mixed in with everybody else and the screen had no way to say otherwise.
     *
     * The default is the common case — correcting somebody's record almost
     * always means correcting somebody who works here — and `all` is one click
     * away because the original reason for including leavers is real: an
     * administrator fixing a departed colleague's joining date has to be able to
     * find them.
     */
    @Query('status') status?: string,
    /** A department id, or `none` for the people the directory places nowhere. */
    @Query('department') department?: string,
  ) {
    const take = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const term = q?.trim() ?? '';

    const byStatus =
      status === 'all'
        ? {}
        : status === 'inactive'
          ? { OR: [{ isActive: false }, { suspendedAt: { not: null } }] }
          // Suspended is not active, whatever the column says: `isActive` is
          // what the directory sync writes and `suspendedAt` is a local
          // decision, and effective access is both.
          : { isActive: true, suspendedAt: null };

    const byDepartment =
      department === undefined || department === ''
        ? {}
        : department === 'none'
          ? { departmentId: null, departmentIdOverride: null }
          : /*
             * The CORRECTION counts, and counts first. Somebody HR moved to
             * Finance belongs in the Finance filter, not in the one AD's stale
             * value implies — and a correction pointing elsewhere takes them OUT
             * of their directory department, which is what an override means.
             */
            {
              OR: [
                { departmentIdOverride: department },
                { departmentIdOverride: null, departmentId: department },
              ],
            };

    const items = await this.prisma.db.user.findMany({
      where: {
        isServiceAccount: false,
        ...byStatus,
        ...byDepartment,
        ...(term.length === 0
          ? {}
          : {
              OR: [
                { displayName: { contains: term, mode: 'insensitive' } },
                { samAccountName: { contains: term, mode: 'insensitive' } },
                { email: { contains: term, mode: 'insensitive' } },
              ],
            }),
      },
      select: PERSON_SELECT,
      // uuidv7 sorts chronologically, so this is join order and needs no index
      // on createdAt. Ascending, because a staff list reads oldest-first.
      orderBy: { id: 'asc' },
      take: take + 1,
      ...(cursor === undefined ? {} : { cursor: { id: cursor }, skip: 1 }),
    });

    const page = items.slice(0, take);
    return {
      items: page.map(shape),
      nextCursor: items.length > take ? (page.at(-1)?.id ?? null) : null,
    };
  }

  @Patch(':id/department')
  @ApiOperation({
    summary: 'Correct which department somebody is in',
    description:
      'Writes departmentIdOverride, which sync never touches. Null clears the correction and the directory value applies again — it does not mean "no department".',
  })
  @ApiZodBody(SetPersonDepartmentDto)
  async setDepartment(
    @Param('id') id: string,
    @Body() body: SetPersonDepartmentDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    const before = await this.prisma.db.user.findUnique({ where: { id }, select: PERSON_SELECT });
    if (before === null) throw new AppException('NOT_FOUND', 'No such person.');

    if (body.departmentId !== null) {
      const exists = await this.prisma.db.department.findUnique({
        where: { id: body.departmentId },
        select: { id: true },
      });
      if (exists === null) throw new AppException('VALIDATION_FAILED', 'No such department.');
    }

    const after = await this.prisma.db.user.update({
      where: { id },
      data: { departmentIdOverride: body.departmentId },
      select: PERSON_SELECT,
    });

    await this.audit.record({
      action: AUDIT_ACTIONS.personDepartmentChanged,
      entityType: 'User',
      entityId: id,
      actorId: principal.user.id,
      // The directory value travels with both sides, so the trail distinguishes
      // "HR moved them" from "AD has said this all along".
      before: { override: before.departmentIdOverride, directory: before.departmentId },
      after: { override: after.departmentIdOverride, directory: after.departmentId },
      fingerprint: fingerprintOf(request),
    });

    return shape(after);
  }

  @Get('teams')
  @ApiOperation({
    summary: 'The team names already in use',
    description:
      'Suggestions for the team field, which is free text. Offering what exists is what keeps eleven teams from acquiring seventeen spellings.',
  })
  async teams(): Promise<string[]> {
    const rows = await this.prisma.db.user.findMany({
      where: { team: { not: null } },
      select: { team: true },
      distinct: ['team'],
      orderBy: { team: 'asc' },
    });
    return rows.flatMap((row) => (row.team === null ? [] : [row.team]));
  }

  @Patch(':id/team')
  @ApiOperation({
    summary: "Set or clear somebody's team",
    description:
      'Free text, and purely local — the directory has no team attribute, so unlike the department this is not an override and nothing overwrites it. Null clears it.',
  })
  @ApiZodBody(SetPersonTeamDto)
  async setTeam(
    @Param('id') id: string,
    @Body() body: SetPersonTeamDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    const before = await this.prisma.db.user.findUnique({ where: { id }, select: PERSON_SELECT });
    if (before === null) throw new AppException('NOT_FOUND', 'No such person.');

    const after = await this.prisma.db.user.update({
      where: { id },
      // Trimmed, and an empty string is null rather than a row that sorts before
      // every real team and shows as a blank suggestion forever.
      data: { team: body.team === null || body.team.trim() === '' ? null : body.team.trim() },
      select: PERSON_SELECT,
    });

    await this.audit.record({
      action: AUDIT_ACTIONS.personTeamChanged,
      entityType: 'User',
      entityId: id,
      actorId: principal.user.id,
      before: { team: before.team },
      after: { team: after.team },
      fingerprint: fingerprintOf(request),
    });

    return shape(after);
  }

  @Patch(':id/roles')
  @ApiOperation({
    summary: 'Grant or revoke roles for one person',
    description:
      'Roles are stored as RoleOverride rows, which are additive and survive the directory refresh that replaces group-derived roles. EMPLOYEE is implicit and is never stored. HR_ADMIN may not grant HR_ADMIN or SUPER_ADMIN.',
  })
  @ApiZodBody(SetPersonRolesDto)
  async setRoles(
    @Param('id') id: string,
    @Body() body: SetPersonRolesDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    const target = await this.prisma.db.user.findUnique({ where: { id }, select: PERSON_SELECT });
    if (target === null) throw new AppException('NOT_FOUND', 'No such person.');

    // EMPLOYEE is what everybody who can authenticate already has; storing it
    // would be a row that grants nothing and has to be reasoned about forever.
    // Typed as the full Role union rather than the narrowed result of the
    // filter, so `wanted.includes(...)` below still accepts every role.
    const wanted: Role[] = [...new Set(body.roles)].filter((role) => role !== 'EMPLOYEE');
    const held = target.roleOverrides.map((o) => o.role);

    const added = wanted.filter((role) => !held.includes(role));
    const removed = held.filter((role) => !wanted.includes(role));
    for (const role of [...added, ...removed]) assertMayGrant(principal, role);

    await this.prisma.db.$transaction([
      this.prisma.db.roleOverride.deleteMany({ where: { userId: id, role: { in: removed } } }),
      ...added.map((role) =>
        this.prisma.db.roleOverride.create({
          data: { userId: id, role, reason: body.reason, grantedBy: principal.user.id },
        }),
      ),
    ]);

    if (added.length > 0) {
      await this.audit.record({
        action: AUDIT_ACTIONS.roleOverrideGranted,
        entityType: 'User',
        entityId: id,
        actorId: principal.user.id,
        after: { roles: added, reason: body.reason },
        fingerprint: fingerprintOf(request),
      });
    }
    if (removed.length > 0) {
      await this.audit.record({
        action: AUDIT_ACTIONS.roleOverrideRevoked,
        entityType: 'User',
        entityId: id,
        actorId: principal.user.id,
        before: { roles: removed },
        fingerprint: fingerprintOf(request),
      });
    }

    // The principal cache holds resolved roles; without this the person keeps
    // the old set until it expires or they sign in again.
    await this.principals.invalidate(id);

    const after = await this.prisma.db.user.findUniqueOrThrow({
      where: { id },
      select: PERSON_SELECT,
    });
    return shape(after);
  }
}

/**
 * The privilege ladder, enforced where it cannot be skipped.
 *
 * An HR administrator who could grant HR_ADMIN or SUPER_ADMIN could grant it to
 * themselves, and a role that can grant itself is not a role. The web hides the
 * options it cannot use, but the web is a suggestion — this is the rule.
 */
function assertMayGrant(principal: Principal, role: Role): void {
  if (principal.user.roles.includes('SUPER_ADMIN')) return;
  if (HR_GRANTABLE.includes(role)) return;
  throw new AppException(
    'FORBIDDEN',
    'Only a super administrator may grant or revoke administrative roles.',
  );
}

/** Directory value and correction side by side, so the UI can show both. */
function shape(row: {
  id: string;
  samAccountName: string;
  displayName: string;
  employeeId: string | null;
  employmentStatus: string | null;
  email: string | null;
  title: string | null;
  avatarUrl: string | null;
  hasDirectoryPhoto: boolean;
  isActive: boolean;
  suspendedAt: Date | null;
  roles: Role[];
  departmentId: string | null;
  departmentIdOverride: string | null;
  departmentRaw: string | null;
  team: string | null;
  dept: { id: string; slug: string; name: unknown } | null;
  deptOverride: { id: string; slug: string; name: unknown } | null;
  birthday: Date | null;
  birthdayOverride: Date | null;
  joinedAt: Date;
  joinedAtOverride: Date | null;
  lastSyncedAt: Date | null;
  roleOverrides: { role: Role; reason: string; expiresAt: Date | null }[];
}) {
  return {
    id: row.id,
    samAccountName: row.samAccountName,
    displayName: row.displayName,
    /*
     * From the directory's own HR fields. `employmentStatus` is what AD says and
     * NOT what decides access here — `isActive` does — so the screen shows both
     * and lets an administrator see when they disagree.
     */
    employeeId: row.employeeId,
    employmentStatus: row.employmentStatus,
    email: row.email,
    title: row.title,
    avatarUrl: row.avatarUrl,
    hasDirectoryPhoto: row.hasDirectoryPhoto,
    isActive: row.isActive,
    suspendedAt: row.suspendedAt,
    lastSyncedAt: row.lastSyncedAt,
    /** What the app uses, and what the directory said, on every field. */
    department: row.deptOverride ?? row.dept,
    departmentDirectory: row.dept,
    departmentIsOverridden: row.departmentIdOverride !== null,
    /*
     * What AD SAID, even when it folded to nothing.
     *
     * A department the resolver could not map leaves `departmentId` null and
     * this column holding a real value, and the screen used to render that as
     * an empty cell — indistinguishable from a person AD says nothing about.
     * Sent so "unmapped" can be shown as the different thing it is.
     */
    departmentRaw: row.departmentRaw,
    team: row.team,
    birthday: row.birthdayOverride ?? row.birthday,
    birthdayDirectory: row.birthday,
    birthdayIsOverridden: row.birthdayOverride !== null,
    joinedAt: row.joinedAtOverride ?? row.joinedAt,
    joinedAtDirectory: row.joinedAt,
    joinedAtIsOverridden: row.joinedAtOverride !== null,
    /** Resolved on the row by the last login or sync. */
    roles: row.roles,
    /** The subset granted here rather than by an AD group. */
    grantedRoles: row.roleOverrides.map((o) => o.role),
  };
}
