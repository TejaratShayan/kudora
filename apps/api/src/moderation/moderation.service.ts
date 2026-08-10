/**
 * Moderation config and the Servatjoo emoji queue.
 *
 * The CONFIG is not a table: all four values live in the settings registry, so
 * they inherit its validation, its audit trail and its admin screen for free. A
 * second settings mechanism for four keys would be a second thing to secure.
 *
 * The QUEUE is a table, and a short-lived one. A row exists between the throw
 * and the moment the recipient's wall claims it; claiming deletes it.
 */
import { Injectable } from '@nestjs/common';

import { AppException } from '../common/errors.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SettingsService } from '../settings/settings.service.js';

/** How many unclaimed throws one person can be holding. */
const QUEUE_CAP = 60;

/** How many one person may throw per day, at everybody combined. */
const THROWS_PER_DAY = 30;

export interface ModerationConfig {
  forbiddenWords: string[];
  playfulPersian: boolean;
  servatjooEnabled: boolean;
  forbiddenEmojis: string[];
}

@Injectable()
export class ModerationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  /**
   * Readable by anyone signed in, and that is intentional rather than an
   * oversight: the compose box needs the word list to check a message before it
   * is sent, and the wall needs to know whether Servatjoo mode is on. Neither
   * list is a secret — they are house rules, and a rule people cannot see is a
   * rule they cannot follow.
   */
  async config(): Promise<ModerationConfig> {
    const [words, playfulPersian, servatjooEnabled, emojis] = await Promise.all([
      this.settings.getRaw('moderation.forbiddenWords'),
      this.settings.getBoolean('moderation.playfulPersian', false),
      this.settings.getBoolean('moderation.servatjooEnabled', false),
      this.settings.getRaw('moderation.forbiddenEmojis'),
    ]);

    /**
     * Narrowed rather than cast. `getRaw` returns whatever is in the JSON
     * column, and a row written by an older build — or by hand — can be any
     * shape at all. A bad list becomes an empty one here instead of a 500 on
     * every wall in the company.
     */
    const list = (value: unknown): string[] =>
      Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

    return {
      forbiddenWords: list(words),
      playfulPersian,
      servatjooEnabled,
      forbiddenEmojis: list(emojis),
    };
  }

  /**
   * Throw one emoji at somebody.
   *
   * Five refusals, in the order that matters to the person doing it:
   *
   *  1. the mode is off — the feature does not exist right now;
   *  2. the emoji is forbidden — an admin took it off the table;
   *  3. the target is yourself — allowed by the UI as a way to preview the
   *     rain, but pointless to store, so it is a no-op rather than an error;
   *  4. the target is inactive — throwing at somebody who has left is a write
   *     nobody will ever read;
   *  5. either cap is reached.
   *
   * The caps are the part that stops this becoming a nuisance vector. Without
   * them one person can fill a colleague's morning with four hundred emoji, and
   * "it was only a joke" is not a defence the person on the receiving end has to
   * accept.
   */
  async throwEmoji(senderId: string, recipientId: string, emoji: string): Promise<void> {
    const config = await this.config();

    if (!config.servatjooEnabled) {
      throw new AppException('FEATURE_DISABLED', 'Servatjoo mode is off.');
    }
    if (config.forbiddenEmojis.includes(emoji)) {
      throw new AppException('VALIDATION_FAILED', 'That emoji is not available.');
    }
    if (senderId === recipientId) return;

    const recipient = await this.prisma.db.user.findUnique({
      where: { id: recipientId },
      select: { isActive: true },
    });
    if (!recipient?.isActive) {
      throw new AppException('NOT_FOUND', 'No such person.');
    }

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [waiting, thrownToday] = await Promise.all([
      this.prisma.db.emojiBurst.count({ where: { recipientId } }),
      this.prisma.db.emojiBurst.count({ where: { senderId, createdAt: { gte: since } } }),
    ]);

    if (waiting >= QUEUE_CAP) {
      // Silently dropped rather than refused: the sender has done nothing
      // wrong, and telling them "that person already has sixty" reports on
      // somebody else's inbox.
      return;
    }
    if (thrownToday >= THROWS_PER_DAY) {
      throw new AppException('RATE_LIMITED', 'That is enough emoji for one day.');
    }

    await this.prisma.db.emojiBurst.create({ data: { senderId, recipientId, emoji } });
  }

  /**
   * Hand over everything waiting for one person and forget it.
   *
   * Read-and-delete in ONE transaction. Two statements would let a second
   * request between them claim the same rows, which on a wall opened in two
   * tabs is not hypothetical — both would rain, and the second would be raining
   * emoji the first already consumed.
   */
  async claim(recipientId: string) {
    return this.prisma.db.$transaction(async (tx) => {
      const waiting = await tx.emojiBurst.findMany({
        where: { recipientId },
        orderBy: { createdAt: 'asc' },
        take: QUEUE_CAP,
        include: { sender: { select: { id: true, displayName: true } } },
      });

      if (waiting.length === 0) return [];

      await tx.emojiBurst.deleteMany({ where: { id: { in: waiting.map((b) => b.id) } } });

      return waiting.map((burst) => ({
        id: burst.id,
        emoji: burst.emoji,
        from: burst.sender,
        createdAt: burst.createdAt.toISOString(),
      }));
    });
  }
}
