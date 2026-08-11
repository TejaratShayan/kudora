/**
 * Replies on a recognition.
 *
 * The `Comment` table has existed since the first schema — soft delete, a
 * thousand-character body, indexed by recognition — and `commentCount` has been
 * selected into every feed row for as long. Nothing has ever written one. This is
 * the feature those columns were waiting for, and it needs no migration.
 *
 * ── The three rules that make a reply box safe ───────────────────────────────
 *
 *  1. **You may only reply to something you can see.** Enforced by reusing
 *     `visibleToViewer` — the same predicate the feed uses — rather than a fresh
 *     check written here. A private recognition between two people must not
 *     become discoverable by anyone who guesses its id and posts on it.
 *
 *  2. **Replies go through the same word list as recognitions.** A blocklist
 *     that stops at the compose box and lets the reply field through is not a
 *     blocklist. Same matcher, same settings key, same refusal that does not
 *     echo which word was matched.
 *
 *  3. **`commentCount` moves in the same transaction as the row.** It is a cache
 *     of a COUNT, and a cache maintained in a second statement is a cache that
 *     drifts the first time something fails in between.
 *
 * Deleting is a soft delete by the author or an administrator. A thread where a
 * reply can vanish without trace reads as broken to the people who saw it; the
 * row stays, the body stops being served, and the count comes down.
 */
import { Body, Controller, Delete, Get, Param, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { findForbidden } from '@kudora/shared';
import type { Request } from 'express';

import { AUDIT_ACTIONS, AuditService, fingerprintOf } from '../audit/audit.service.js';
import { CurrentUser } from '../auth/auth.decorators.js';
import { AppException } from '../common/errors.js';
import { ApiZodBody } from '../common/openapi/zod-api.decorators.js';
import { CreateCommentDto } from '../contracts/comment.contracts.js';
import { ModerationService } from '../moderation/moderation.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { visibleToViewer } from './recognition-visibility.js';
import type { Principal } from '../auth/principal.service.js';

const ADMIN_ROLES = ['HR_ADMIN', 'SUPER_ADMIN'];

/**
 * The author as a full user summary, matching every other embedded person in the
 * API. The avatar component needs the same shape wherever it renders, and a
 * narrower one here would make the reply thread the only place it cannot.
 */
const COMMENT_SELECT = {
  id: true,
  recognitionId: true,
  body: true,
  createdAt: true,
  user: {
    select: {
      id: true,
      samAccountName: true,
      displayName: true,
      avatarUrl: true,
      hasDirectoryPhoto: true,
      title: true,
      dept: { select: { id: true, slug: true, name: true } },
    },
  },
} as const;

@ApiTags('recognitions')
@Controller('recognitions')
export class CommentsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly moderation: ModerationService,
    private readonly audit: AuditService,
  ) {}

  @Get(':id/comments')
  @ApiOperation({
    summary: 'Replies on a recognition',
    description:
      'Only readable by somebody who can see the recognition itself. Deleted replies are absent, not tombstoned.',
  })
  async list(@Param('id') id: string, @CurrentUser() principal: Principal) {
    await this.assertVisible(id, principal);

    return this.prisma.db.comment.findMany({
      where: { recognitionId: id, deletedAt: null },
      orderBy: { createdAt: 'asc' },
      select: COMMENT_SELECT,
    });
  }

  @Post(':id/comments')
  @ApiOperation({ summary: 'Reply to a recognition' })
  @ApiZodBody(CreateCommentDto)
  async create(
    @Param('id') id: string,
    @Body() body: CreateCommentDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ) {
    await this.assertVisible(id, principal);

    const { forbiddenWords } = await this.moderation.config();
    if (findForbidden(body.body, forbiddenWords).length > 0) {
      // Deliberately does not say which word. Naming it turns the refusal into a
      // way to enumerate the blocklist a word at a time.
      throw new AppException(
        'VALIDATION_FAILED',
        'That reply contains a word this workspace does not allow.',
      );
    }

    const created = await this.prisma.db.$transaction(async (tx) => {
      const comment = await tx.comment.create({
        data: { recognitionId: id, userId: principal.user.id, body: body.body },
        select: COMMENT_SELECT,
      });
      // Same transaction: the count is a cache of what the table holds.
      await tx.recognition.update({
        where: { id },
        data: { commentCount: { increment: 1 } },
      });
      return comment;
    });

    await this.audit.record({
      action: AUDIT_ACTIONS.commentPosted,
      entityType: 'Recognition',
      entityId: id,
      actorId: principal.user.id,
      fingerprint: fingerprintOf(request),
    });

    return created;
  }

  @Delete(':id/comments/:commentId')
  @ApiOperation({
    summary: 'Remove a reply',
    description: 'The author, or an administrator. Soft delete — the row stays, the body stops being served.',
  })
  async remove(
    @Param('id') id: string,
    @Param('commentId') commentId: string,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ): Promise<{ ok: true }> {
    const comment = await this.prisma.db.comment.findFirst({
      where: { id: commentId, recognitionId: id, deletedAt: null },
      select: { id: true, userId: true },
    });
    // Absent and not-yours are the same answer: neither tells somebody probing
    // ids whether a reply exists.
    if (comment === null) throw new AppException('NOT_FOUND', 'No such reply.');

    const isAdmin = principal.user.roles.some((role) => ADMIN_ROLES.includes(role));
    if (comment.userId !== principal.user.id && !isAdmin) {
      throw new AppException('NOT_FOUND', 'No such reply.');
    }

    await this.prisma.db.$transaction([
      this.prisma.db.comment.update({ where: { id: commentId }, data: { deletedAt: new Date() } }),
      this.prisma.db.recognition.update({
        where: { id },
        data: { commentCount: { decrement: 1 } },
      }),
    ]);

    await this.audit.record({
      action: AUDIT_ACTIONS.commentRemoved,
      entityType: 'Recognition',
      entityId: id,
      actorId: principal.user.id,
      after: { commentId, byAuthor: comment.userId === principal.user.id },
      fingerprint: fingerprintOf(request),
    });

    return { ok: true };
  }

  /**
   * The same predicate the feed uses, not a second opinion about who may read
   * what. A private recognition must not become discoverable by posting on it.
   */
  private async assertVisible(recognitionId: string, principal: Principal): Promise<void> {
    const visible = await this.prisma.db.recognition.findFirst({
      where: {
        id: recognitionId,
        ...visibleToViewer({
          userId: principal.user.id,
          isAdmin: principal.user.roles.some((role) => ADMIN_ROLES.includes(role)),
        }),
      },
      select: { id: true },
    });
    if (visible === null) throw new AppException('NOT_FOUND', 'No such recognition.');
  }
}
