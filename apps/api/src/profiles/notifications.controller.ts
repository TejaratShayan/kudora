/**
 * `/notifications` — the read side of a write path that already existed.
 *
 * Recognitions and celebrations have been CREATING Notification rows since
 * their features landed; nothing ever served them, so every notification in the
 * database was written for a reader that could not exist. This controller is
 * that reader.
 */
import { Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { CurrentUser } from '../auth/auth.decorators.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { Principal } from '../auth/principal.service.js';

/** A doorbell, not an archive — older read rows age out rather than paginating. */
const NOTIFICATION_LIMIT = 50;

const NOTIFICATION_SELECT = {
  id: true,
  type: true,
  payload: true,
  groupKey: true,
  readAt: true,
  createdAt: true,
} as const;

@ApiTags('people')
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @ApiOperation({
    summary: 'My latest notifications, unread first',
    description: 'Capped at 50. Older read notifications age out of view rather than paginating — a notification feed is a doorbell, not an archive.',
  })
  async list(@CurrentUser() principal: Principal) {
    const userId = principal.user.id;

    /*
     * ── TWO QUERIES, BECAUSE ONE `orderBy` CANNOT SAY THIS ──────────────────
     *
     * The order wanted is "unread first, each group newest first". That was
     * written as `[{ readAt: { sort: 'asc', nulls: 'first' } }, { createdAt:
     * 'desc' }]`, which gets the unread to the top and then sorts everything
     * else BY WHEN IT WAS READ, ascending — oldest-read first. `createdAt` only
     * ever broke ties between rows sharing an identical `readAt`.
     *
     * That is not a subtle drift, because reading is a bulk act: `POST
     * /notifications/read` stamps one timestamp across everything outstanding,
     * so each visit leaves a BATCH sharing a `readAt`. The batches then come
     * back oldest-first while the rows inside each are newest-first, and the
     * list reads as though it had not been sorted at all — last week's above
     * this morning's, with today's on the bottom.
     *
     * Prisma cannot express `ORDER BY (readAt IS NULL) DESC, createdAt DESC`,
     * because ordering on a nullable column always orders on its VALUE as well
     * as its null-ness. Two queries say it exactly, and a `take` on each is the
     * honest way to cap: sorting in memory would have to fetch everything first
     * to know which 50 it was keeping.
     *
     * Both are served by `@@index([userId, readAt, createdAt(sort: Desc)])`.
     */
    const unread = await this.prisma.db.notification.findMany({
      where: { userId, readAt: null },
      orderBy: { createdAt: 'desc' },
      take: NOTIFICATION_LIMIT,
      select: NOTIFICATION_SELECT,
    });

    if (unread.length >= NOTIFICATION_LIMIT) return unread;

    const read = await this.prisma.db.notification.findMany({
      where: { userId, readAt: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: NOTIFICATION_LIMIT - unread.length,
      select: NOTIFICATION_SELECT,
    });

    return [...unread, ...read];
  }

  /**
   * All-or-nothing on purpose. Per-item read tracking is inventory management
   * for a doorbell: the product question a notification answers is "did
   * anything happen since I last looked", and opening the list is the answer.
   */
  @Post('read')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Mark everything read' })
  async markAllRead(@CurrentUser() principal: Principal): Promise<void> {
    await this.prisma.db.notification.updateMany({
      where: { userId: principal.user.id, readAt: null },
      data: { readAt: new Date() },
    });
  }
}
