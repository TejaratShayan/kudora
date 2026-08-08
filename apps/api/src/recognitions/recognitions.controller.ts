import { Body, Controller, Get, Headers, HttpCode, HttpStatus, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { CurrentUser } from '../auth/auth.decorators.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RecognitionsService, type SendResult } from './recognitions.service.js';
import { publicOnly, visibleToViewer } from './recognition-visibility.js';
import type { Principal } from '../auth/principal.service.js';

@ApiTags('recognitions')
@Controller('recognitions')
export class RecognitionsController {
  constructor(
    private readonly recognitions: RecognitionsService,
    private readonly prisma: PrismaService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Send Kudos',
    description:
      'Requires a message and at least one label. Charged per recipient from the ' +
      'sender’s monthly allowance. Pass an Idempotency-Key header so a retried ' +
      'request cannot send twice.',
  })
  async send(
    @CurrentUser() principal: Principal,
    @Body() body: unknown,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<SendResult> {
    // Validation happens in the service against live admin settings, not against a
    // schema frozen at deploy time.
    return this.recognitions.send(principal.user.id, body, idempotencyKey);
  }

  @Get()
  @ApiOperation({
    summary: 'The wall',
    description: 'Public recognitions only. Private ones never appear here.',
  })
  async feed(@Query('cursor') cursor?: string, @Query('limit') limit?: string) {
    const take = Math.min(Number(limit ?? 20) || 20, 50);
    const rows = await this.prisma.db.recognition.findMany({
      // publicOnly(), not visibleToViewer(): the company wall shows nothing private,
      // not even your own.
      where: publicOnly(),
      orderBy: { createdAt: 'desc' },
      take: take + 1,
      ...(cursor === undefined ? {} : { cursor: { id: cursor }, skip: 1 }),
      select: {
        id: true,
        amount: true,
        message: true,
        createdAt: true,
        reactionCount: true,
        commentCount: true,
        sender: { select: { id: true, displayName: true, avatarUrl: true } },
        receiver: { select: { id: true, displayName: true, avatarUrl: true } },
        tags: { select: { tag: { select: { id: true, slug: true, label: true, color: true, icon: true } } } },
      },
    });

    const items = rows.slice(0, take);
    return { items, nextCursor: rows.length > take ? (items.at(-1)?.id ?? null) : null };
  }

  @Get('mine')
  @ApiOperation({ summary: 'Recognitions I sent or received, including private ones' })
  async mine(@CurrentUser() principal: Principal) {
    return this.prisma.db.recognition.findMany({
      where: {
        AND: [
          { OR: [{ senderId: principal.user.id }, { receiverId: principal.user.id }] },
          visibleToViewer({ userId: principal.user.id, isAdmin: false }),
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true,
        amount: true,
        message: true,
        visibility: true,
        createdAt: true,
        senderId: true,
        receiverId: true,
      },
    });
  }
}
