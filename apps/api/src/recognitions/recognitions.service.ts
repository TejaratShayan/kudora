import { Injectable, Logger } from '@nestjs/common';

import {
  applyMultiplier,
  applyPairCap,
  makeSendRecognitionSchema,
  totalCostOf,
  type RecognitionLimits,
  type SendRecognitionInput,
} from '@kudora/shared';

import { AppConfigService } from '../config/config.service.js';
import { AppException } from '../common/errors.js';
import { findForbidden } from '@kudora/shared';
import { ModerationService } from '../moderation/moderation.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SETTING_KEYS, SettingsService } from '../settings/settings.service.js';
import { ensureWallet } from '../wallets/ensure-wallet.js';
import { startOfLocalDay } from '../common/time/company-time.js';
import { Prisma } from '../generated/prisma/client.js';
import type { TransactionClient } from '../prisma/prisma.service.js';

export interface SendResult {
  batchId: string | null;
  recognitionIds: string[];
  totalCharged: number;
  totalCredited: number;
  totalForfeited: number;
  remainingAllowance: number;
}

/**
 * Sending recognition — the core loop (§5, feature 4).
 *
 * Everything here runs inside ONE transaction holding row locks on every wallet
 * involved, because a send touches at least two balances and the anti-trading cap
 * reads-then-writes `PairCredit`. Holding the sender's wallet lock is what serialises
 * concurrent sends from the same person, which is what makes the cap's
 * read-modify-write safe without a second lock: two sends from different people
 * touch different `PairCredit` rows (the key is receiver+sender), and two sends from
 * the SAME person queue on that person's wallet row.
 *
 * Rules are read from `Setting`, never from the shared constants. The constants only
 * bootstrap the table; reading them here would make the admin panel silently
 * ineffective.
 */
@Injectable()
export class RecognitionsService {
  private readonly logger = new Logger(RecognitionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly moderation: ModerationService,
    private readonly config: AppConfigService,
  ) {}

  async limits(): Promise<RecognitionLimits> {
    return {
      minAmount: await this.settings.getInt('recognition.minAmount', 5),
      maxAmount: await this.settings.getInt('recognition.maxAmount', 100),
      messageMinLength: await this.settings.getInt('recognition.messageMinLength', 10),
      messageMaxLength: await this.settings.getInt('recognition.messageMaxLength', 500),
      maxTags: await this.settings.getInt('recognition.maxTags', 3),
    };
  }

  /**
   * Validates against the CURRENT admin-configured limits.
   *
   * The controller's pipe already parsed the body with the default schema; this
   * re-parse is what makes a runtime settings change take effect immediately rather
   * than at the next deploy.
   */
  async parse(raw: unknown): Promise<SendRecognitionInput> {
    const schema = makeSendRecognitionSchema(await this.limits());
    const result = schema.safeParse(raw);
    if (!result.success) {
      throw new AppException('VALIDATION_FAILED', 'This recognition is not valid', {
        issues: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    return result.data;
  }

  async send(senderId: string, raw: unknown, idempotencyKey?: string): Promise<SendResult> {
    const input = await this.parse(raw);

    if (input.receiverIds.includes(senderId)) {
      // Also enforced by a CHECK constraint, but a clear message beats a 500.
      throw new AppException('VALIDATION_FAILED', 'You cannot send Kudos to yourself');
    }

    // Replay of a completed request returns the original result rather than sending
    // again. The key is written inside the sending transaction, so a request that
    // committed always has one — see `recordIdempotency`.
    if (idempotencyKey !== undefined) {
      const replay = await this.replayOf(senderId, idempotencyKey);
      if (replay !== null) return replay;
    }

    await this.assertProfanityFree(input.message);

    const period = await this.prisma.db.allowancePeriod.findFirst({
      where: { status: 'OPEN' },
      // `opensAt` because the per-recipient limit is scoped to THIS period, and
      // the period is the only thing that knows when the month began.
      select: { id: true, opensAt: true },
    });
    if (period === null) {
      throw new AppException('FEATURE_DISABLED', 'No allowance period is currently open');
    }

    const season = await this.prisma.db.season.findFirst({
      where: { isActive: true },
      select: { id: true },
    });

    const totalCost = totalCostOf(input);
    const maxPerDay = await this.settings.getInt('recognition.maxPerDay', 15);
    const maxPerRecipient = await this.settings.getInt(
      'recognition.maxPerRecipientPerMonth',
      5,
    );
    /**
     * The per-pair cap, or 0 when an admin has switched enforcement off.
     *
     * `applyPairCap` treats a cap of 0 as unlimited, so the toggle collapses into the
     * same code path rather than branching around the cap entirely — which is what
     * keeps "disabled" from also skipping the PairCredit bookkeeping that a later
     * re-enable depends on.
     */
    /**
     * When an admin last cleared the limits, if ever.
     *
     * Read here rather than inside the check so one send is measured against one
     * instant, and so the reset is visible in the same place as the limits it
     * moves.
     */
    const limitsResetAt = await this.settings.getInstant(SETTING_KEYS.recognitionLimitsResetAt);

    const antiTradingEnabled = await this.settings.getBoolean('antiTrading.enabled', true);
    const pairCap = antiTradingEnabled
      ? await this.settings.getInt('antiTrading.pairSpendableCapPerSeason', 150)
      : 0;

    const result = await this.prisma.db.$transaction(async (tx) => {
      // Lock every wallet this send touches, in a deterministic order, before reading
      // any balance. Sorting prevents two concurrent sends deadlocking by grabbing
      // the same two rows in opposite orders.
      const userIds = [senderId, ...input.receiverIds].sort();
      await tx.$queryRaw(Prisma.sql`
        SELECT "id" FROM "Wallet"
        WHERE "periodId" = ${period.id}::uuid
          AND "userId" IN (${Prisma.join(userIds.map((id) => Prisma.sql`${id}::uuid`))})
        ORDER BY "userId"
        FOR UPDATE
      `);

      const receivers = await tx.user.findMany({
        where: { id: { in: input.receiverIds } },
        select: { id: true, isActive: true, suspendedAt: true },
      });
      if (receivers.length !== input.receiverIds.length) {
        throw new AppException('NOT_FOUND', 'One of those people no longer exists');
      }
      // Suspended as well as deactivated: the directory does not know about a
      // suspension, so checking `isActive` alone would let Kudos flow to
      // somebody an administrator has locked out this morning.
      if (receivers.some((r) => !r.isActive || r.suspendedAt !== null)) {
        throw new AppException('VALIDATION_FAILED', 'You cannot send Kudos to a deactivated account');
      }

      await this.assertWithinRateLimits(tx, senderId, input, {
        maxPerDay,
        maxPerRecipient,
        periodOpenedAt: period.opensAt,
        limitsResetAt,
      });

      // Read once for however many receivers this send has: the sender is the
      // same person for all of them, and each notification stores their name.
      const sender = await tx.user.findUniqueOrThrow({
        where: { id: senderId },
        select: { displayName: true },
      });
      const senderName = sender.displayName;

      const senderWallet = await ensureWallet(tx, senderId, period.id);

      if (senderWallet.givingBalance < totalCost) {
        throw new AppException(
          'VALIDATION_FAILED',
          `That costs ${totalCost}ᵏ but you have ${senderWallet.givingBalance}ᵏ left this month`,
          { required: totalCost, available: senderWallet.givingBalance },
        );
      }

      const tags = await tx.tag.findMany({
        where: { id: { in: input.tagIds }, isActive: true },
        select: { id: true, multiplierBps: true },
      });
      if (tags.length !== input.tagIds.length) {
        throw new AppException('VALIDATION_FAILED', 'One of those labels is unavailable');
      }
      // The label scales the amount; the sender always chose the amount themselves.
      const bestBps = Math.max(...tags.map((t) => t.multiplierBps));

      const batch =
        input.receiverIds.length > 1
          ? await tx.recognitionBatch.create({
              data: {
                senderId,
                totalCost,
                recipients: input.receiverIds.length,
              },
              select: { id: true },
            })
          : null;

      const recognitionIds: string[] = [];
      let givingBalance = senderWallet.givingBalance;
      let totalCredited = 0;
      let totalForfeited = 0;

      for (const receiverId of input.receiverIds) {
        const credited = applyMultiplier(input.amount, bestBps);
        const bonus = credited - input.amount;

        // ── the anti-trading cap ──────────────────────────────────────────────
        const pair =
          season === null
            ? null
            : await tx.pairCredit.findUnique({
                where: {
                  receiverId_senderId_seasonId: {
                    receiverId,
                    senderId,
                    seasonId: season.id,
                  },
                },
                select: { spendableTotal: true },
              });

        /*
         * NO SEASON, NO CAP.
         *
         * The cap is "this much spendable from one colleague PER SEASON", and it
         * is the season that lets it accumulate: `PairCredit` is keyed by one.
         * Without an active season nothing accumulated, and the cap degraded
         * into "cut any single recognition above the cap" — in production, with
         * the cap at 50ᵏ and the maximum send at 100ᵏ, that halved every 100ᵏ
         * recognition from everybody, including a colleague's first, while a
         * pair already past the cap could keep trading underneath it. It was
         * failing at both halves of its job; 1,600ᵏ was clawed back from twenty
         * people in two days before anyone noticed.
         *
         * The honest rule without a window to accumulate over is not to apply a
         * per-window rule at all. The setting's help text says so.
         */
        const { spendable, forfeited } =
          season === null
            ? { spendable: credited, forfeited: 0 }
            : applyPairCap({
                faceValue: credited,
                alreadySpendable: pair?.spendableTotal ?? 0,
                cap: pairCap,
              });

        const recognition = await tx.recognition.create({
          data: {
            senderId,
            receiverId,
            batchId: batch?.id ?? null,
            amount: input.amount,
            bonusAmount: bonus,
            multiplierBps: bestBps,
            spendableAmount: spendable,
            forfeitedAmount: forfeited,
            message: input.message,
            visibility: input.visibility,
            tags: {
              create: tags.map((t) => ({ tagId: t.id, multiplierBps: t.multiplierBps })),
            },
          },
          select: { id: true },
        });
        recognitionIds.push(recognition.id);

        // Carries the receiver's earned balance forward if this is the first thing
        // to touch them in a new period — a send must never be what zeroes somebody.
        const receiverWallet = await ensureWallet(tx, receiverId, period.id);

        givingBalance -= input.amount;
        await tx.ledgerEntry.create({
          data: {
            userId: senderId,
            wallet: 'GIVING',
            type: 'SEND',
            delta: -input.amount,
            balanceAfter: givingBalance,
            refType: 'Recognition',
            refId: recognition.id,
            periodId: period.id,
          },
        });

        // RECEIVE always posts at face value; the cap claws back separately, so
        // SEND and RECEIVE totals still reconcile exactly and the forfeit is
        // auditable rather than a silent non-credit.
        let earned = receiverWallet.earnedBalance + input.amount;
        await tx.ledgerEntry.create({
          data: {
            userId: receiverId,
            wallet: 'EARNED',
            type: 'RECEIVE',
            delta: input.amount,
            balanceAfter: earned,
            refType: 'Recognition',
            refId: recognition.id,
            periodId: period.id,
          },
        });

        if (bonus > 0) {
          earned += bonus;
          await tx.ledgerEntry.create({
            data: {
              userId: receiverId,
              wallet: 'EARNED',
              type: 'BONUS',
              delta: bonus,
              balanceAfter: earned,
              refType: 'Recognition',
              refId: recognition.id,
              periodId: period.id,
              reason: 'Label multiplier, funded by the company pool',
            },
          });
        }

        if (forfeited > 0) {
          earned -= forfeited;
          await tx.ledgerEntry.create({
            data: {
              userId: receiverId,
              wallet: 'EARNED',
              type: 'PAIR_CAP_FORFEIT',
              delta: -forfeited,
              balanceAfter: earned,
              refType: 'Recognition',
              refId: recognition.id,
              periodId: period.id,
              reason: 'Beyond the per-colleague cap for this season',
            },
          });
        }

        await tx.wallet.update({
          where: { userId_periodId: { userId: receiverId, periodId: period.id } },
          data: {
            earnedBalance: { increment: spendable },
            lifetimeEarned: { increment: spendable },
            version: { increment: 1 },
          },
        });

        if (season !== null) {
          await tx.pairCredit.upsert({
            where: {
              receiverId_senderId_seasonId: { receiverId, senderId, seasonId: season.id },
            },
            create: {
              receiverId,
              senderId,
              seasonId: season.id,
              receivedTotal: credited,
              spendableTotal: spendable,
              forfeitedTotal: forfeited,
              recognitionCount: 1,
            },
            update: {
              receivedTotal: { increment: credited },
              spendableTotal: { increment: spendable },
              forfeitedTotal: { increment: forfeited },
              recognitionCount: { increment: 1 },
              lastAt: new Date(),
            },
          });
        }

        await tx.notification.create({
          data: {
            userId: receiverId,
            type: 'RECOGNITION_RECEIVED',
            payload: {
              recognitionId: recognition.id,
              senderId,
              /*
               * The NAME, not only the id. The client renders "{{name}} thanked
               * you" and falls back to "Somebody thanked you" when the payload
               * carries no name — which was every notification ever written,
               * because this object had the id and nothing else. A recognition
               * is from a person; the notification for it said it was from
               * nobody in particular.
               *
               * Snapshotted rather than joined on read, deliberately. The
               * notification records what was true when it was sent, and a
               * rename six months later should not rewrite the sentence
               * somebody already read.
               */
              senderName,
              amount: input.amount,
              spendable,
              forfeited,
            },
          },
        });

        totalCredited += spendable;
        totalForfeited += forfeited;
      }

      await tx.wallet.update({
        where: { userId_periodId: { userId: senderId, periodId: period.id } },
        data: {
          givingBalance: { decrement: totalCost },
          lifetimeGiven: { increment: totalCost },
          version: { increment: 1 },
        },
      });

      const sendResult = {
        batchId: batch?.id ?? null,
        recognitionIds,
        totalCharged: totalCost,
        totalCredited,
        totalForfeited,
        remainingAllowance: givingBalance,
      } satisfies SendResult;

      if (idempotencyKey !== undefined) {
        await this.recordIdempotency(tx, senderId, idempotencyKey, sendResult);
      }

      return sendResult;
    });

    this.logger.log(
      { senderId, recipients: input.receiverIds.length, totalCost: result.totalCharged },
      'Recognition sent',
    );
    return result;
  }

  /**
   * Anti-collusion limits (§5). Both are per-sender counts, so they are safe to read
   * inside the transaction that already holds the sender's wallet lock.
   *
   * ── BOTH WINDOWS USED TO BE ROLLING, AND NEITHER SHOULD BE ──────────────────
   *
   * They were `Date.now() - 24h` and `Date.now() - 30 days`, which are not the
   * things the settings are named after and not what the messages say.
   *
   * The per-recipient one was the visible fault. `maxPerRecipientPerMonth` is 5,
   * the refusal reads "you have already thanked that person 5 times this month",
   * and a new month began this morning — but the count still reached back into
   * the last one, so the answer was no for another week and a half. A rule that
   * resets on a date people can see is a rule they can work with; a 30-day
   * shadow trailing each individual send is not, and cannot be explained to the
   * person it refuses. It is now scoped to the OPEN ALLOWANCE PERIOD, which is
   * what "this month" means everywhere else in this product — the Jalali month
   * the giving allowance itself resets on.
   *
   * The daily one has the same shape: a rolling 24 hours tells somebody who sent
   * their fifteenth at 18:00 that they cannot send at 09:00 the next morning.
   * It now counts from local midnight in the company timezone.
   */
  private async assertWithinRateLimits(
    tx: TransactionClient,
    senderId: string,
    input: SendRecognitionInput,
    limits: {
      maxPerDay: number;
      maxPerRecipient: number;
      periodOpenedAt: Date;
      limitsResetAt: Date | null;
    },
  ): Promise<void> {
    /**
     * An admin reset moves the start of BOTH windows forward, never back.
     *
     * `later` rather than "use the reset if there is one": a reset from last month
     * is not a reason to count this month from last month, and a reset is meant to
     * forgive what came before it rather than to re-admit it.
     */
    const later = (a: Date, b: Date | null): Date =>
      b !== null && b.getTime() > a.getTime() ? b : a;

    const dayStart = later(
      startOfLocalDay(new Date(), this.config.company.timezone),
      limits.limitsResetAt,
    );
    const today = await tx.recognition.count({
      where: { senderId, createdAt: { gte: dayStart }, deletedAt: null },
    });
    if (today + input.receiverIds.length > limits.maxPerDay) {
      throw new AppException(
        'RATE_LIMITED',
        `You can send at most ${limits.maxPerDay} recognitions a day`,
        { sentToday: today, limit: limits.maxPerDay },
      );
    }

    const monthStart = later(limits.periodOpenedAt, limits.limitsResetAt);

    for (const receiverId of input.receiverIds) {
      const toThisPerson = await tx.recognition.count({
        where: {
          senderId,
          receiverId,
          createdAt: { gte: monthStart },
          deletedAt: null,
        },
      });
      if (toThisPerson >= limits.maxPerRecipient) {
        throw new AppException(
          'RATE_LIMITED',
          `You have already thanked that person ${limits.maxPerRecipient} times this month`,
          { receiverId, limit: limits.maxPerRecipient },
        );
      }
    }
  }

  /**
   * The admin-managed forbidden-word list, enforced where it counts.
   *
   * Two things changed from the first version of this method, and both were
   * defects rather than taste:
   *
   *  - IT READ THE WRONG LIST. The check consumed a `BlockedWord` table that no
   *    endpoint ever wrote, while the moderation screen wrote
   *    `moderation.forbiddenWords` in the settings registry that nothing ever
   *    read. Two halves of one feature, each pointed at a store the other could
   *    not see. The registry wins because it is the one with an admin screen,
   *    an audit trail and validation; `BlockedWord` is now legacy.
   *
   *  - IT MATCHED SUBSTRINGS. `message.includes('ass')` blocks "masterclass",
   *    and an ASCII `toLowerCase` haystack has no notion of a Persian word
   *    boundary at all. The shared matcher is whole-word and Unicode-aware, and
   *    it is the SAME function the compose box runs — so the browser's kind
   *    early warning and the server's refusal can never disagree about what is
   *    forbidden.
   *
   * The names of the matched words are deliberately not echoed back: the client
   * already knows them (it fetched the same list), and an error body is not the
   * place to enumerate the company's blocklist for whoever is probing the API.
   */
  private async assertProfanityFree(message: string): Promise<void> {
    const { forbiddenWords } = await this.moderation.config();
    if (findForbidden(message, forbiddenWords).length > 0) {
      throw new AppException('VALIDATION_FAILED', 'That message contains blocked language');
    }
  }

  private async replayOf(userId: string, key: string): Promise<SendResult | null> {
    const existing = await this.prisma.db.idempotencyKey.findUnique({
      where: { userId_key: { userId, key } },
      select: { responseBody: true, completedAt: true },
    });
    if (existing?.completedAt == null || existing.responseBody == null) return null;
    return existing.responseBody as unknown as SendResult;
  }

  /**
   * Written INSIDE the sending transaction, which is the only place it is safe.
   *
   * It used to be written afterwards, in a transaction of its own, with a comment
   * arguing that a crash in the window between the two costs a replay rather than a
   * double charge. It is the other way round: the coins had already committed, so a
   * retry that found no key sent them again. The ledger was named as the backstop,
   * but `@@unique([userId, type, refType, refId])` keys on the ID of the Recognition
   * the retry is about to CREATE, which is a new one every time — it can never
   * collide, and so it never caught this.
   *
   * Committing the key with the movement makes the two atomic: a rolled-back send
   * leaves no key and is retried correctly, and a committed send leaves one that a
   * retry replays. Two genuinely concurrent requests carrying the same key collide on
   * `@@unique([userId, key])` and one of them fails, which is the right failure — it
   * is refusing to spend the same allowance twice.
   */
  private async recordIdempotency(
    tx: TransactionClient,
    userId: string,
    key: string,
    result: SendResult,
  ): Promise<void> {
    /*
     * `create`, not `upsert`.
     *
     * An upsert here would quietly UPDATE the row a concurrent retry had already
     * written and carry on sending, which is the whole failure wearing a different
     * hat — the constraint that exists to stop the second charge would never be
     * reached. A plain insert makes `@@unique([userId, key])` the guard it was
     * declared to be: the loser of the race rolls back, having spent nothing.
     *
     * Nothing else in the codebase writes this table, so there is no in-progress row
     * to reconcile with; `lockedAt` and the nullable `completedAt` are from a
     * reserve-then-complete design that was never built, and committing the finished
     * row with the money gives the same guarantee without the second write.
     */
    await tx.idempotencyKey.create({
      data: {
        userId,
        key,
        endpoint: 'POST /recognitions',
        requestHash: '',
        statusCode: 201,
        responseBody: result as unknown as Prisma.InputJsonValue,
        completedAt: new Date(),
      },
    });
  }
}
