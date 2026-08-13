/**
 * Correcting the two dates the directory gets wrong.
 *
 * `birthdayOverride` and `joinedAtOverride` have been in the schema since the
 * celebrations feature, complete with a comment explaining that sync must never
 * touch them — "correcting someone's birthday must not be undone at 02:00 the
 * next morning". Profiles and celebrations read them. Nothing has ever written
 * one. This is the writer.
 *
 * ── Who may change what, and why they differ ─────────────────────────────────
 *
 * A **birthday** is a personal fact. You may set your own, and HR may correct
 * it — 42% of the live directory has no department and the dates are worse, so
 * somebody has to be able to fix them.
 *
 * A **joining date** is an employment fact, and it is not editable by the person
 * it belongs to at any privilege level. It decides anniversary awards and the
 * prorated first allowance, both of which pay real Kudos: self-service there
 * would let anybody grant themselves a five-year anniversary bonus this
 * afternoon. HR_ADMIN and SUPER_ADMIN only, and audited.
 *
 * Setting an override to null restores the directory value rather than blanking
 * the date — "undo my correction" and "this person has no birthday" are
 * different requests, and only the first is expressible here.
 */
import { Body, Controller, Get, Param, Patch, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { AUDIT_ACTIONS, AuditService, fingerprintOf } from '../audit/audit.service.js';
import { CurrentUser, Roles } from '../auth/auth.decorators.js';
import { AppException } from '../common/errors.js';
import { ApiZodBody } from '../common/openapi/zod-api.decorators.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  SuspendUserDto,
  UpdateMyDatesDto,
  UpdatePersonDatesDto,
} from '../contracts/people.contracts.js';
import { PrincipalService } from '../auth/principal.service.js';
import { TokenService } from '../auth/token.service.js';
import type { Principal } from '../auth/principal.service.js';

/** Midday UTC, so no timezone can shift a date-only value onto the previous day. */
function asDay(value: string | null): Date | null {
  return value === null ? null : new Date(`${value}T12:00:00.000Z`);
}

const DATE_SELECT = {
  id: true,
  displayName: true,
  birthday: true,
  birthdayOverride: true,
  birthdaySource: true,
  joinedAt: true,
  joinedAtOverride: true,
  joinedAtSource: true,
  showBirthday: true,
} as const;

@ApiTags('profiles')
@Controller()
export class PeopleAdminController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly principals: PrincipalService,
  ) {}

  @Get('me/dates')
  @ApiOperation({ summary: 'My birthday and joining date, and where each came from' })
  async myDates(@CurrentUser() principal: Principal) {
    return this.prisma.db.user.findUniqueOrThrow({
      where: { id: principal.user.id },
      select: DATE_SELECT,
    });
  }

  /**
   * My own birthday. Not my joining date — see the note at the top of the file.
   */
  @Patch('me/dates')
  @ApiOperation({
    summary: 'Correct my own birthday',
    description:
      'The joining date is deliberately absent: it decides anniversary awards and the prorated first allowance, so it is HR’s to set.',
  })
  @ApiZodBody(UpdateMyDatesDto)
  async updateMine(
    @Body() body: UpdateMyDatesDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    const before = await this.prisma.db.user.findUniqueOrThrow({
      where: { id: principal.user.id },
      select: DATE_SELECT,
    });

    const updated = await this.prisma.db.user.update({
      where: { id: principal.user.id },
      data: {
        ...(body.birthday === undefined
          ? {}
          : {
              birthdayOverride: asDay(body.birthday),
              // Back to DIRECTORY when the correction is withdrawn, so the
              // profile stops claiming a value somebody set by hand.
              birthdaySource: body.birthday === null ? 'DIRECTORY' : 'ADMIN',
            }),
        ...(body.showBirthday === undefined ? {} : { showBirthday: body.showBirthday }),
      },
      select: DATE_SELECT,
    });

    await this.audit.record({
      action: AUDIT_ACTIONS.personDatesChanged,
      entityType: 'User',
      entityId: principal.user.id,
      actorId: principal.user.id,
      before: { birthdayOverride: before.birthdayOverride, showBirthday: before.showBirthday },
      after: { birthdayOverride: updated.birthdayOverride, showBirthday: updated.showBirthday },
      fingerprint: fingerprintOf(request),
    });

    return updated;
  }

  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @Get('admin/users/:id/dates')
  @ApiOperation({ summary: "One person's dates, with the directory values alongside" })
  async personDates(@Param('id') id: string) {
    return this.prisma.db.user.findUniqueOrThrow({ where: { id }, select: DATE_SELECT });
  }

  @Roles('HR_ADMIN', 'SUPER_ADMIN')
  @Patch('admin/users/:id/dates')
  @ApiOperation({
    summary: 'Correct a person’s birthday or joining date',
    description:
      'Writes the override columns, which the nightly directory sync never touches. Null restores the directory value rather than clearing the date.',
  })
  @ApiZodBody(UpdatePersonDatesDto)
  async updatePerson(
    @Param('id') id: string,
    @Body() body: UpdatePersonDatesDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    const before = await this.prisma.db.user.findUnique({ where: { id }, select: DATE_SELECT });
    if (before === null) throw new AppException('NOT_FOUND', 'No such person.');

    const joinedAt = body.joinedAt === undefined ? undefined : asDay(body.joinedAt);
    if (joinedAt != null && joinedAt.getTime() > Date.now()) {
      // A joining date in the future would make years-of-service negative and
      // the prorated allowance nonsense.
      throw new AppException('VALIDATION_FAILED', 'A joining date cannot be in the future.');
    }

    const updated = await this.prisma.db.user.update({
      where: { id },
      data: {
        ...(body.birthday === undefined
          ? {}
          : {
              birthdayOverride: asDay(body.birthday),
              birthdaySource: body.birthday === null ? 'DIRECTORY' : 'ADMIN',
            }),
        ...(joinedAt === undefined
          ? {}
          : {
              joinedAtOverride: joinedAt,
              joinedAtSource: joinedAt === null ? 'DIRECTORY' : 'ADMIN',
            }),
      },
      select: DATE_SELECT,
    });

    await this.audit.record({
      action: AUDIT_ACTIONS.personDatesChanged,
      entityType: 'User',
      entityId: id,
      actorId: principal.user.id,
      // Both dates pay Kudos — an anniversary award and a prorated allowance —
      // so the before and after are recorded rather than just the fact of a change.
      before: {
        birthdayOverride: before.birthdayOverride,
        joinedAtOverride: before.joinedAtOverride,
      },
      after: {
        birthdayOverride: updated.birthdayOverride,
        joinedAtOverride: updated.joinedAtOverride,
      },
      fingerprint: fingerprintOf(request),
    });

    return updated;
  }
}

/**
 * Suspending and restoring an account.
 *
 * ── Why this is not `isActive` ───────────────────────────────────────────────
 *
 * `isActive` belongs to the directory: the nightly sync sets it true on every
 * run that finds the account in AD. A suspension written there would be undone
 * by breakfast, so it lives in `suspendedAt`, which sync never touches — the
 * same separation the date overrides use, for the same reason.
 *
 * Effective access is `isActive AND suspendedAt IS NULL`, and that pair is
 * checked in four places: sign-in, the principal load behind every authenticated
 * request, the people queries, and the send path's receiver validation.
 */
@ApiTags('admin')
@Controller('admin/users')
export class UserSuspensionController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly principals: PrincipalService,
    private readonly tokens: TokenService,
  ) {}

  @Roles('SUPER_ADMIN')
  @Post(':id/suspend')
  @ApiOperation({
    summary: 'Suspend an account',
    description:
      'Blocks sign-in, ends any live session, removes the person from search and the leaderboard, and refuses Kudos sent to them. Their history is untouched.',
  })
  @ApiZodBody(SuspendUserDto)
  async suspend(
    @Param('id') id: string,
    @Body() body: SuspendUserDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    if (id === principal.user.id) {
      // Locking yourself out of the only role that can unlock anybody is a
      // support call at best and an outage at worst.
      throw new AppException('VALIDATION_FAILED', 'You cannot suspend your own account.');
    }

    const target = await this.prisma.db.user.findUnique({
      where: { id },
      select: { id: true, suspendedAt: true, isServiceAccount: true },
    });
    if (target === null) throw new AppException('NOT_FOUND', 'No such person.');
    if (target.suspendedAt !== null) {
      throw new AppException('CONFLICT', 'That account is already suspended.');
    }

    const updated = await this.prisma.db.user.update({
      where: { id },
      data: {
        suspendedAt: new Date(),
        suspendedById: principal.user.id,
        suspendedReason: body.reason,
      },
      select: SUSPENSION_SELECT,
    });

    /*
     * Drop the cached principal immediately. Without this the person keeps
     * working until the cache expires — seconds rather than minutes, but a
     * suspension that takes effect "shortly" is not what an administrator
     * pressing this button believes they are doing.
     */
    await this.principals.invalidate(id);

    /*
     * And revoke the refresh tokens, which is what the directory sync already
     * does when it deactivates a leaver.
     *
     * Belt and braces: `principals.load` runs on the refresh path too, so a
     * suspended account could not have refreshed its way to a new access token
     * anyway. But that leaves "this person has no sessions" true only because
     * one check happens to sit in the right place, and the rows say otherwise.
     * Revoking makes the database agree with the decision, so a future change
     * to the refresh path cannot quietly reopen a door an administrator
     * believes they closed.
     */
    const revoked = await this.tokens.revokeAllForUser(id);

    await this.audit.record({
      action: AUDIT_ACTIONS.userSuspended,
      entityType: 'User',
      entityId: id,
      actorId: principal.user.id,
      after: { reason: body.reason, sessionsRevoked: revoked },
      fingerprint: fingerprintOf(request),
    });

    return updated;
  }

  @Roles('SUPER_ADMIN')
  @Post(':id/restore')
  @ApiOperation({
    summary: 'Lift a suspension',
    description:
      'Clears the suspension. Whether the person can sign in again also depends on the directory — an account AD has disabled stays inactive.',
  })
  async restore(
    @Param('id') id: string,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    const updated = await this.prisma.db.user.updateMany({
      where: { id, suspendedAt: { not: null } },
      data: { suspendedAt: null, suspendedById: null, suspendedReason: null },
    });
    if (updated.count === 0) {
      throw new AppException('CONFLICT', 'That account is not suspended.');
    }

    await this.principals.invalidate(id);
    await this.audit.record({
      action: AUDIT_ACTIONS.userRestored,
      entityType: 'User',
      entityId: id,
      actorId: principal.user.id,
      fingerprint: fingerprintOf(request),
    });

    return this.prisma.db.user.findUniqueOrThrow({ where: { id }, select: SUSPENSION_SELECT });
  }

  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @Get('suspended')
  @ApiOperation({ summary: 'Everyone currently suspended, and why' })
  async list() {
    return this.prisma.db.user.findMany({
      where: { suspendedAt: { not: null } },
      orderBy: { suspendedAt: 'desc' },
      select: SUSPENSION_SELECT,
    });
  }
}

const SUSPENSION_SELECT = {
  id: true,
  displayName: true,
  samAccountName: true,
  avatarUrl: true,
  isActive: true,
  suspendedAt: true,
  suspendedReason: true,
  suspendedBy: { select: { id: true, displayName: true } },
} as const;
