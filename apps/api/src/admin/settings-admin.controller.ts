/**
 * `/admin/settings`, `/admin/allowance` and `/admin/tags` (feature 3).
 *
 * ROLES. Writes here are SUPER_ADMIN only. That is stricter than it first looks —
 * HR_ADMIN can already trigger a directory sync — but the difference is that these
 * routes change how much money the company creates every month, for everyone, in one
 * request. HR_ADMIN gets read access so the people who actually field the "why is my
 * allowance 400?" questions can answer them without being able to change the answer.
 *
 * The one exception is the per-user override: HR_ADMIN may set it, because it is
 * bounded to one named person, carries a mandatory written reason, and is exactly the
 * kind of individual exception HR is there to make. Company-wide rules are not.
 */
import { Body, Controller, Delete, Get, Param, Patch, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { fingerprintOf } from '../audit/audit.service.js';
import { CurrentUser, Roles } from '../auth/auth.decorators.js';
import { ApiZodBody } from '../common/openapi/zod-api.decorators.js';
import {
  CreateAllowanceRuleDto,
  CreateTagDto,
  SetAllowanceOverrideDto,
  UpdateAllowanceRuleDto,
  UpdateSettingsDto,
  UpdateTagDto,
} from '../contracts/settings-admin.contracts.js';
import { SettingsAdminService } from './settings-admin.service.js';
import type { Principal } from '../auth/principal.service.js';

@ApiTags('admin')
@Controller('admin')
export class SettingsAdminController {
  constructor(private readonly admin: SettingsAdminService) {}

  // ── settings ──────────────────────────────────────────────────────────────

  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @Get('settings')
  @ApiOperation({
    summary: 'Every editable business rule, with its current value',
    description:
      'The list is the allow-list: a key absent here cannot be written. `isDefault` means no row exists yet and the product is running on the bootstrap value.',
  })
  async listSettings() {
    return this.admin.listSettings();
  }

  @Roles('SUPER_ADMIN')
  @Patch('settings')
  @ApiOperation({
    summary: 'Change one or more business rules',
    description:
      'All-or-nothing. Values are validated per key and against each other (a minimum send cannot exceed the maximum). Nothing is retroactive: changing an allowance does not re-grant the open period, and changing the pair cap does not re-score past recognitions.',
  })
  @ApiZodBody(UpdateSettingsDto)
  async updateSettings(
    @Body() body: UpdateSettingsDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    return this.admin.updateSettings(body.updates, principal.user.id, fingerprintOf(request));
  }

  @Roles('SUPER_ADMIN')
  @Post('settings/recognition/reset-limits')
  @ApiOperation({
    summary: 'Clear the send limits for everybody, from now',
    description:
      'The limits already reset on their own — the per-recipient one when the allowance period turns, the daily one at local midnight. This is the release valve for the case that cannot wait. It moves the point both are counted from; no recognition is altered, and nothing about the configured numbers changes.',
  })
  async resetRecognitionLimits(
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    return this.admin.resetRecognitionLimits(principal.user.id, fingerprintOf(request));
  }

  // ── allowance ─────────────────────────────────────────────────────────────

  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @Get('allowance')
  @ApiOperation({ summary: 'The company default, every rule, and every per-person override' })
  async listAllowance() {
    return this.admin.listAllowanceRules();
  }

  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @Get('departments')
  @ApiOperation({
    summary: 'Every department, for building an allowance rule',
    description:
      'A reference read. Allowance rules are created by department id, so a screen that can only see the departments that already have a rule can never create the first one.',
  })
  async listDepartments() {
    return this.admin.listDepartments();
  }

  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @Get('allowance/preview/:userId')
  @ApiOperation({
    summary: "One person's effective allowance, and which tier decided it",
    description:
      'Resolution order is user → role + department → role → department → company default.',
  })
  async previewAllowance(@Param('userId') userId: string) {
    return this.admin.previewAllowance(userId);
  }

  @Roles('SUPER_ADMIN')
  @Post('allowance/rules')
  @ApiOperation({ summary: 'Add a department, role or department+role allowance rule' })
  @ApiZodBody(CreateAllowanceRuleDto)
  async createAllowanceRule(
    @Body() body: CreateAllowanceRuleDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    return this.admin.createAllowanceRule(body, principal.user.id, fingerprintOf(request));
  }

  @Roles('SUPER_ADMIN')
  @Patch('allowance/rules/:id')
  @ApiOperation({
    summary: 'Change a rule’s amount, or deactivate it',
    description:
      'Who the rule applies to is fixed at creation. Retargeting a rule in place would make the audit trail the only record that a whole group’s allowance moved — delete and recreate instead; both are audited.',
  })
  @ApiZodBody(UpdateAllowanceRuleDto)
  async updateAllowanceRule(
    @Param('id') id: string,
    @Body() body: UpdateAllowanceRuleDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    return this.admin.updateAllowanceRule(id, body, principal.user.id, fingerprintOf(request));
  }

  @Roles('SUPER_ADMIN')
  @Delete('allowance/rules/:id')
  @ApiOperation({ summary: 'Remove an allowance rule' })
  async deleteAllowanceRule(
    @Param('id') id: string,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ): Promise<{ ok: true }> {
    await this.admin.deleteAllowanceRule(id, principal.user.id, fingerprintOf(request));
    return { ok: true };
  }

  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @Post('allowance/overrides')
  @ApiOperation({
    summary: 'Set one person’s allowance, with a written reason',
    description:
      'The most specific tier; beats every rule. Takes effect on the next monthly grant, not the open period.',
  })
  @ApiZodBody(SetAllowanceOverrideDto)
  async setAllowanceOverride(
    @Body() body: SetAllowanceOverrideDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    return this.admin.setAllowanceOverride(body, principal.user.id, fingerprintOf(request));
  }

  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @Delete('allowance/overrides/:userId')
  @ApiOperation({ summary: 'Remove an override so the rules apply again' })
  async clearAllowanceOverride(
    @Param('userId') userId: string,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ): Promise<{ ok: true }> {
    await this.admin.clearAllowanceOverride(userId, principal.user.id, fingerprintOf(request));
    return { ok: true };
  }

  // ── labels ────────────────────────────────────────────────────────────────

  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @Get('tags')
  @ApiOperation({ summary: 'Every label, active or retired, with its usage count' })
  async listTags() {
    return this.admin.listTags();
  }

  @Roles('SUPER_ADMIN')
  @Post('tags')
  @ApiOperation({ summary: 'Create a label' })
  @ApiZodBody(CreateTagDto)
  async createTag(
    @Body() body: CreateTagDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    return this.admin.createTag(body, principal.user.id, fingerprintOf(request));
  }

  @Roles('SUPER_ADMIN')
  @Patch('tags/:id')
  @ApiOperation({
    summary: 'Edit a label',
    description:
      'The slug is fixed — it appears in saved filters and analytics. A multiplier change applies to future sends only; each recognition stores the weight it was awarded at.',
  })
  @ApiZodBody(UpdateTagDto)
  async updateTag(
    @Param('id') id: string,
    @Body() body: UpdateTagDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    return this.admin.updateTag(id, body, principal.user.id, fingerprintOf(request));
  }

  @Roles('SUPER_ADMIN')
  @Delete('tags/:id')
  @ApiOperation({
    summary: 'Retire a label',
    description:
      'Hides it from the composer. Never deletes: every recognition that carries it stays intact and still displays. The last active label cannot be retired.',
  })
  async deactivateTag(
    @Param('id') id: string,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    return this.admin.deactivateTag(id, principal.user.id, fingerprintOf(request));
  }
}
