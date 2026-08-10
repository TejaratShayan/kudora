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
    return this.prisma.db.notification.findMany({
      where: { userId: principal.user.id },
      /**
       * Unread first, then newest. A pure-recency sort buries the one unread
       * item under this morning's already-read pile, which defeats the badge
       * that brought the person here.
       */
      orderBy: [{ readAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'desc' }],
      take: 50,
      select: {
        id: true,
        type: true,
        payload: true,
        groupKey: true,
        readAt: true,
        createdAt: true,
      },
    });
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
