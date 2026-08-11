/**
 * Admin surface for role mapping and directory operations.
 *
 * Authorization is by `@Roles()` on every route — there is no route here that
 * inspects a client-supplied field to decide who may call it. SUPER_ADMIN owns role
 * assignment because granting roles is how you grant everything else; HR_ADMIN can
 * read the mappings and trigger a sync, which is operational rather than privileged.
 */
import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { fingerprintOf } from '../audit/audit.service.js';
import { CurrentUser, Roles } from '../auth/auth.decorators.js';
import { ApiZodBody } from '../common/openapi/zod-api.decorators.js';
import {
  CreateRoleMappingDto,
  GrantRoleOverrideDto,
  RevokeRoleOverrideDto,
  UpdateRoleMappingDto,
} from '../contracts/admin.contracts.js';
import { JobsService } from '../jobs/jobs.service.js';
import { JobsWorker } from '../jobs/jobs.worker.js';
import { JOB_DIRECTORY_SYNC } from '../sync/ldap-sync.job.js';
import { AccessAdminService } from './access-admin.service.js';
import type { Principal } from '../auth/principal.service.js';

@ApiTags('admin')
@Controller('admin')
export class AccessAdminController {
  constructor(
    private readonly admin: AccessAdminService,
    private readonly jobs: JobsService,
    private readonly worker: JobsWorker,
  ) {}

  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @Get('role-mappings')
  @ApiOperation({ summary: 'List AD group → role mappings' })
  async listRoleMappings() {
    return this.admin.listRoleMappings();
  }

  @Roles('SUPER_ADMIN')
  @Post('role-mappings')
  @ApiOperation({ summary: 'Map an AD group DN onto a role' })
  @ApiZodBody(CreateRoleMappingDto)
  async createRoleMapping(
    @Body() body: CreateRoleMappingDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    return this.admin.createRoleMapping(body, principal.user.id, fingerprintOf(request));
  }

  @Roles('SUPER_ADMIN')
  @Patch('role-mappings/:id')
  @ApiOperation({ summary: 'Change or deactivate a role mapping' })
  @ApiZodBody(UpdateRoleMappingDto)
  async updateRoleMapping(
    @Param('id') id: string,
    @Body() body: UpdateRoleMappingDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    return this.admin.updateRoleMapping(id, body, principal.user.id, fingerprintOf(request));
  }

  @Roles('SUPER_ADMIN')
  @Delete('role-mappings/:id')
  @ApiOperation({ summary: 'Remove a role mapping' })
  async deleteRoleMapping(
    @Param('id') id: string,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ): Promise<{ ok: true }> {
    await this.admin.deleteRoleMapping(id, principal.user.id, fingerprintOf(request));
    return { ok: true };
  }

  @Roles('SUPER_ADMIN')
  @Get('role-overrides')
  @ApiOperation({ summary: 'Local role grants for one user' })
  async listOverrides(@Query('userId') userId: string) {
    return this.admin.listOverrides(userId);
  }

  @Roles('SUPER_ADMIN')
  @Post('role-overrides')
  @ApiOperation({ summary: 'Grant a role that no AD group provides' })
  @ApiZodBody(GrantRoleOverrideDto)
  async grantOverride(
    @Body() body: GrantRoleOverrideDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    return this.admin.grantOverride(body, principal.user.id, fingerprintOf(request));
  }

  @Roles('SUPER_ADMIN')
  @Delete('role-overrides')
  @ApiOperation({ summary: 'Revoke a local role grant' })
  @ApiZodBody(RevokeRoleOverrideDto)
  async revokeOverride(
    @Body() body: RevokeRoleOverrideDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ): Promise<{ ok: true }> {
    await this.admin.revokeOverride(body, principal.user.id, fingerprintOf(request));
    return { ok: true };
  }

  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @Get('directory/unmapped-departments')
  @ApiOperation({
    summary: 'AD department strings with no canonical mapping',
    description:
      'The review queue from ADR-0002. Unmapped values are never guessed at; an admin maps them and the next sync picks the mapping up.',
  })
  async unmappedDepartments() {
    return this.admin.unmappedDepartments();
  }

  /**
   * Queues a sync rather than running it inline. A full directory pull takes long
   * enough that holding an HTTP connection open for it would time out behind most
   * reverse proxies, and the job is idempotent, so queueing loses nothing.
   */
  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @Post('directory/sync')
  @ApiOperation({ summary: 'Queue an immediate directory sync' })
  async triggerSync(@CurrentUser() principal: Principal): Promise<{ jobId: string | null }> {
    const { id } = await this.jobs.enqueue({
      name: JOB_DIRECTORY_SYNC,
      data: { trigger: 'manual', actorId: principal.user.id },
    });
    // Poke the worker so the admin who pressed the button does not wait out a
    // poll interval before anything visibly happens.
    this.worker.notify();
    return { jobId: id };
  }
}
