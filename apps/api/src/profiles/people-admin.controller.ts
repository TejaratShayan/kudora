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
import { Body, Controller, Get, Param, Patch, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { AUDIT_ACTIONS, AuditService, fingerprintOf } from '../audit/audit.service.js';
import { CurrentUser, Roles } from '../auth/auth.decorators.js';
import { AppException } from '../common/errors.js';
import { ApiZodBody } from '../common/openapi/zod-api.decorators.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { UpdateMyDatesDto, UpdatePersonDatesDto } from '../contracts/people.contracts.js';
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
