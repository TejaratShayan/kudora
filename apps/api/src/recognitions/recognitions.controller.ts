import { Body, Controller, Get, Headers, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { CurrentUser } from '../auth/auth.decorators.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RecognitionsService, type SendResult } from './recognitions.service.js';
import { z } from 'zod';

import { AppException } from '../common/errors.js';
import { ApiZodBody } from '../common/openapi/zod-api.decorators.js';
import { createZodDto } from '../common/validation/zod-dto.js';
import { Prisma } from '../generated/prisma/client.js';
import { visibleToViewer, wallVisibleTo } from './recognition-visibility.js';
import type { Principal } from '../auth/principal.service.js';

/**
 * Bounded like the Servatjoo emoji: a ZWJ sequence is several code points, so
 * "one emoji" cannot be length 1, and 32 stops the field carrying a sentence.
 */
const toggleReactionSchema = z.object({ emoji: z.string().trim().min(1).max(32) }).strict();
export class ToggleReactionDto extends createZodDto('ToggleReaction', toggleReactionSchema) {}

/**
 * Join rows to tags.
 *
 * `RecognitionTag` is a join table, so selecting `tags: { select: { tag: … } }`
 * yields `[{ tag: {…} }]` — the row, not the tag. Spreading that straight into
 * the response sent the client a list of wrappers whose `label` is undefined,
 * and the wall crashed on `tag.label[locale]` with "Cannot read properties of
 * undefined (reading 'fa')".
 *
 * It had always been wrong and could not show until now: the crash needs a
 * recognition that CARRIES a tag, and until the first one was sent in
 * production `tags.map` never ran over a non-empty array.
 */
function unwrapTags<T>(tags: { tag: T }[]): T[] {
  return tags.map((row) => row.tag);
}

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
  async feed(
    @CurrentUser() principal: Principal,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
    /**
     * WHICH WALL. The client has always sent this and the route never had the
     * parameter, so "My team" and "Mentions of me" both quietly served the
     * company feed — the buttons changed which one looked pressed and nothing
     * else.
     */
    @Query('scope') scope?: string,
    /** Same story: `tag` was sent on every request and read by nothing. */
    @Query('tag') tag?: string | string[],
  ) {
    const take = Math.min(Number(limit ?? 20) || 20, 50);
    const tags = tag === undefined ? [] : Array.isArray(tag) ? tag : [tag];

    /*
     * `team` is the viewer's department, and the OVERRIDE wins — somebody HR
     * moved to Finance belongs to Finance's wall, not to the one AD's stale
     * value implies.
     */
    const viewer = await this.prisma.db.user.findUniqueOrThrow({
      where: { id: principal.user.id },
      select: { departmentId: true, departmentIdOverride: true },
    });
    const departmentId = viewer.departmentIdOverride ?? viewer.departmentId;

    const scoped =
      scope === 'mentions'
        ? [{ OR: [{ senderId: principal.user.id }, { receiverId: principal.user.id }] }]
        : scope === 'team' || scope === 'department'
          ? departmentId === null
            // No department means no team wall. Returning the company feed here
            // would be the same silent substitution this parameter exists to end.
            ? [{ id: { equals: '00000000-0000-0000-0000-000000000000' } }]
            : [
                {
                  OR: [
                    { sender: { departmentId } },
                    { receiver: { departmentId } },
                  ],
                },
              ]
          : [];

    const tagFilter =
      tags.length === 0 ? [] : [{ tags: { some: { tag: { slug: { in: tags } } } } }];

    const rows = await this.prisma.db.recognition.findMany({
      /*
       * The wall shows public recognitions and the private ones THIS VIEWER is
       * party to — see wallVisibleTo, which also explains why an administrator
       * gets no more than anybody else here.
       */
      where: { AND: [wallVisibleTo(principal.user.id), ...scoped, ...tagFilter] },
      orderBy: { createdAt: 'desc' },
      take: take + 1,
      ...(cursor === undefined ? {} : { cursor: { id: cursor }, skip: 1 }),
      select: {
        id: true,
        amount: true,
        /*
         * The tag multiplier's top-up, funded by the company pool. The client's
         * type has always declared `bonusAmount` and the select never asked for
         * it, so `item.amount + item.bonusAmount` was `number + undefined` and
         * the explorer's amount column read NaN. TypeScript cannot catch that:
         * the response is typed by the DTO the client believes in, not by the
         * columns the query selected.
         */
        bonusAmount: true,
        /*
         * The card renders a private recognition quietly and without a cheer
         * button, so it has to know which it is.
         */
        visibility: true,
        /*
         * Which send this recognition was part of.
         *
         * `RecognitionBatch` has existed since the composer learned to take more
         * than one recipient, `batchId` is written on every row, and no reader
         * ever asked for it — so one message sent to five colleagues arrived on
         * the wall as five identical cards. The rows are right; a recognition
         * really is per-person, because the credit, the ledger entry and the
         * anti-trading cap all are. Only the PRESENTATION was wrong.
         */
        batchId: true,
        message: true,
        createdAt: true,
        reactionCount: true,
        commentCount: true,
        sender: { select: { id: true, displayName: true, avatarUrl: true } },
        receiver: { select: { id: true, displayName: true, avatarUrl: true } },
        tags: { select: { tag: { select: { id: true, slug: true, label: true, color: true, icon: true } } } },
        /**
         * Raw reaction rows, aggregated below per emoji with the VIEWER's own
         * state. The cheer button renders pressed-or-not from this, so a feed
         * without it makes every cheer look untaken until the first click —
         * which then "removes" a cheer the screen never showed.
         */
        reactions: { select: { emoji: true, userId: true } },
      },
    });

    const items = rows.slice(0, take).map(({ reactions, ...row }) => {
      const byEmoji = new Map<string, { emoji: string; count: number; mine: boolean }>();
      for (const reaction of reactions) {
        const entry = byEmoji.get(reaction.emoji) ?? { emoji: reaction.emoji, count: 0, mine: false };
        entry.count += 1;
        if (reaction.userId === principal.user.id) entry.mine = true;
        byEmoji.set(reaction.emoji, entry);
      }
      return { ...row, tags: unwrapTags(row.tags), reactions: [...byEmoji.values()] };
    });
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

  /**
   * Toggle a cheer.
   *
   * One write path for both directions, and the UNIQUE constraint is the
   * arbiter: try to create, and a P2002 conflict means "already cheered", so
   * the same request becomes the un-cheer. Reading first and branching would
   * leave a window where two tabs both read "not cheered" and both insert —
   * which the constraint would turn into an error a user has to see. This way
   * the race resolves to one cheer and one quiet removal.
   *
   * `reactionCount` is denormalised on the recognition row for the feed, so it
   * moves in the SAME transaction as the reaction row. A count updated after
   * the fact is a count that drifts the first time a request dies in between.
   */
  /**
   * One recognition, by id.
   *
   * DECLARED AFTER `mine` ON PURPOSE. Nest matches in declaration order, so a
   * `:id` route above it would swallow `/recognitions/mine` and answer it with
   * "no such recognition" — the kind of break that looks like a data problem.
   *
   * `visibleToViewer`, not `publicOnly`: the wall hides private recognitions
   * from everyone, but a direct link to one you sent or received should open.
   * A viewer with no business seeing it gets NOT_FOUND rather than FORBIDDEN,
   * because "this exists and you may not see it" is itself something they may
   * not see.
   */
  @Get(':id')
  @ApiOperation({ summary: 'A single recognition' })
  async one(@Param('id') id: string, @CurrentUser() principal: Principal) {
    const row = await this.prisma.db.recognition.findFirst({
      where: { id, AND: [visibleToViewer({ userId: principal.user.id, isAdmin: false })] },
      select: {
        id: true,
        amount: true,
        /*
         * The tag multiplier's top-up, funded by the company pool. The client's
         * type has always declared `bonusAmount` and the select never asked for
         * it, so `item.amount + item.bonusAmount` was `number + undefined` and
         * the explorer's amount column read NaN. TypeScript cannot catch that:
         * the response is typed by the DTO the client believes in, not by the
         * columns the query selected.
         */
        bonusAmount: true,
        /*
         * Which send this recognition was part of.
         *
         * `RecognitionBatch` has existed since the composer learned to take more
         * than one recipient, `batchId` is written on every row, and no reader
         * ever asked for it — so one message sent to five colleagues arrived on
         * the wall as five identical cards. The rows are right; a recognition
         * really is per-person, because the credit, the ledger entry and the
         * anti-trading cap all are. Only the PRESENTATION was wrong.
         */
        batchId: true,
        message: true,
        createdAt: true,
        reactionCount: true,
        commentCount: true,
        sender: { select: { id: true, displayName: true, avatarUrl: true } },
        receiver: { select: { id: true, displayName: true, avatarUrl: true } },
        tags: { select: { tag: { select: { id: true, slug: true, label: true, color: true, icon: true } } } },
        reactions: { select: { emoji: true, userId: true } },
      },
    });
    if (row === null) throw new AppException('NOT_FOUND', 'No such recognition.');

    const { reactions, ...rest } = row;
    const byEmoji = new Map<string, { emoji: string; count: number; mine: boolean }>();
    for (const reaction of reactions) {
      const entry = byEmoji.get(reaction.emoji) ?? { emoji: reaction.emoji, count: 0, mine: false };
      entry.count += 1;
      if (reaction.userId === principal.user.id) entry.mine = true;
      byEmoji.set(reaction.emoji, entry);
    }
    return { ...rest, tags: unwrapTags(rest.tags), reactions: [...byEmoji.values()] };
  }

  @Post(':id/reactions')
  @ApiOperation({
    summary: 'Cheer a recognition, or take the cheer back',
    description:
      'Toggles. Visible recognitions only — reacting is a statement about a post you can see.',
  })
  @ApiZodBody(ToggleReactionDto)
  async toggleReaction(
    @Param('id') id: string,
    @Body() body: ToggleReactionDto,
    @CurrentUser() principal: Principal,
  ) {
    const { emoji } = body;

    const visible = await this.prisma.db.recognition.findFirst({
      where: { id, AND: [visibleToViewer({ userId: principal.user.id, isAdmin: false })] },
      select: { id: true, visibility: true },
    });
    if (visible === null) throw new AppException('NOT_FOUND', 'No such recognition.');

    /*
     * A private recognition cannot be cheered, and the refusal lives here rather
     * than only in the hidden button.
     *
     * A cheer is a public gesture: it appears as a count on a card and it is one
     * more person's name attached to a message meant for two. There is no way to
     * express "I cheered this privately", so the honest answer is that the
     * affordance does not exist on these at all.
     */
    if (visible.visibility === 'PRIVATE') {
      throw new AppException('FORBIDDEN', 'A private recognition cannot be cheered.');
    }

    await this.prisma.db.$transaction(async (tx) => {
      try {
        await tx.reaction.create({
          data: { recognitionId: id, userId: principal.user.id, emoji },
        });
        await tx.recognition.update({
          where: { id },
          data: { reactionCount: { increment: 1 } },
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          await tx.reaction.delete({
            where: {
              recognitionId_userId_emoji: {
                recognitionId: id,
                userId: principal.user.id,
                emoji,
              },
            },
          });
          await tx.recognition.update({
            where: { id },
            data: { reactionCount: { decrement: 1 } },
          });
          return;
        }
        throw error;
      }
    });

    return this.reactionSummary(id, principal.user.id);
  }

  /** The post-toggle read: aggregated per emoji, with the caller's own state. */
  private async reactionSummary(id: string, viewerId: string) {
    const [row, reactions] = await Promise.all([
      this.prisma.db.recognition.findUniqueOrThrow({
        where: { id },
        select: { id: true, reactionCount: true },
      }),
      this.prisma.db.reaction.findMany({
        where: { recognitionId: id },
        select: { emoji: true, userId: true },
      }),
    ]);

    const byEmoji = new Map<string, { emoji: string; count: number; mine: boolean }>();
    for (const reaction of reactions) {
      const entry = byEmoji.get(reaction.emoji) ?? {
        emoji: reaction.emoji,
        count: 0,
        mine: false,
      };
      entry.count += 1;
      if (reaction.userId === viewerId) entry.mine = true;
      byEmoji.set(reaction.emoji, entry);
    }

    return { ...row, reactions: [...byEmoji.values()] };
  }
}
