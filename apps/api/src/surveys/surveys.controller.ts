/**
 * `/surveys` (answering) and `/admin/surveys` (running them) — feature 9.
 *
 * WHAT IS NOT HERE IS THE POINT. There is no `GET /admin/surveys/:id/responses`, no
 * `GET /surveys/:id/responses/:responderId`, and no filter parameter that would let
 * an admin narrow an aggregate until it describes one person. Those endpoints are
 * absent by design, not by omission — see ADR-0005, and the test that reads this
 * file to make sure they stay absent.
 */
import { Body, Controller, Get, Param, Patch, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { fingerprintOf } from '../audit/audit.service.js';
import { CurrentUser, Roles } from '../auth/auth.decorators.js';
import { ApiZodBody } from '../common/openapi/zod-api.decorators.js';
import {
  CreateSurveyDto,
  UpdateSurveyDto,
  SetSurveyStatusDto,
  SubmitResponseDto,
} from '../contracts/survey.contracts.js';
import { SurveysService } from './surveys.service.js';
import type { Principal } from '../auth/principal.service.js';

@ApiTags('surveys')
@Controller('surveys')
export class SurveysController {
  constructor(private readonly surveys: SurveysService) {}

  @Get()
  @ApiOperation({
    summary: 'Surveys I can answer now',
    description:
      'Includes whether I have already answered — computed as a count, never by returning my response.',
  })
  async open(@CurrentUser() principal: Principal) {
    return this.surveys.openFor(principal.user.id);
  }

  @Post(':id/responses')
  @ApiOperation({
    summary: 'Answer a survey',
    description:
      'Responses are PSEUDONYMOUS, not anonymous, and the form says so: your identity is stored so that one person cannot vote twice, so participation can be recognised, and so you can change your mind. No endpoint anywhere returns who said what — administrators see aggregates only, and only above the survey’s reveal threshold. Answering again replaces your previous answers.',
  })
  @ApiZodBody(SubmitResponseDto)
  async respond(
    @Param('id') id: string,
    @Body() body: SubmitResponseDto,
    @CurrentUser() principal: Principal,
  ) {
    return this.surveys.respond(principal.user.id, id, body.answers);
  }
}

@ApiTags('admin')
@Controller('admin/surveys')
export class SurveysAdminController {
  constructor(private readonly surveys: SurveysService) {}

  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @Get()
  @ApiOperation({
    summary: 'Every survey, with a response COUNT',
    description: 'A count is the only shape in which this surface may learn about participation.',
  })
  async list() {
    return this.surveys.listForAdmin();
  }

  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @Get(':id/results')
  @ApiOperation({
    summary: 'Aggregated results',
    description:
      'Withheld ENTIRELY below the survey’s reveal threshold — not rounded, not "fewer than 5", because in a team of six that still names people. Free-text answers are never returned to an administrator at all: a verbatim comment in a company of 72 is identifiable by voice alone.',
  })
  async results(@Param('id') id: string) {
    return this.surveys.resultsFor(id);
  }

  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @Post()
  @ApiOperation({ summary: 'Create a survey' })
  @ApiZodBody(CreateSurveyDto)
  async create(
    @Body() body: CreateSurveyDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    return this.surveys.create(body, principal.user.id, fingerprintOf(request));
  }

  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @Patch(':id')
  @ApiOperation({
    summary: 'Edit a survey',
    description:
      'The whole survey is sent, as on create. Before anyone has answered, everything can change. After, only the title, the description, the wording of each question and the closing date can — adding, removing or reordering questions, changing what a question takes, narrowing who can be named, lowering the reveal threshold or moving the opening date would rewrite what people already answered, and is refused. A scored survey is final.',
  })
  @ApiZodBody(UpdateSurveyDto)
  async update(
    @Param('id') id: string,
    @Body() body: UpdateSurveyDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    return this.surveys.update(id, body, principal.user.id, fingerprintOf(request));
  }

  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @Post(':id/status')
  @ApiOperation({
    summary: 'Open or close a survey',
    description: 'A scored survey is finished and cannot be reopened.',
  })
  @ApiZodBody(SetSurveyStatusDto)
  async setStatus(
    @Param('id') id: string,
    @Body() body: SetSurveyStatusDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    return this.surveys.setStatus(id, body.status, principal.user.id, fingerprintOf(request));
  }

  @Roles('SUPER_ADMIN', 'HR_ADMIN')
  @Post(':id/score')
  @ApiOperation({
    summary: 'Compute aggregates and award achievements',
    description:
      'Safe to run repeatedly: aggregates are upserted rather than rebuilt, and badges collide on their unique constraint rather than being awarded twice.',
  })
  async score(
    @Param('id') id: string,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    return this.surveys.score(id, principal.user.id, fingerprintOf(request));
  }
}
