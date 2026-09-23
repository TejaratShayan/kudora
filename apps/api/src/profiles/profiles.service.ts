/**
 * Public profiles and avatars (features 2 and 10).
 *
 * THE PRIVACY RULE IS THE WHOLE JOB. A profile is the one screen where one person's
 * recognitions are shown to another, so the timeline composes `timelineFor` from
 * recognition-visibility.ts rather than writing its own `where` — the same filter the
 * wall and search use, tested in privacy.test.ts. Writing a second one here is how a
 * private recognition leaks: not through a missing check, but through a second check
 * that drifts from the first.
 *
 * THE COUNTS ARE A DIFFERENT QUESTION. Balances and totals deliberately do NOT filter
 * by visibility. A private recognition is real money and real appreciation; hiding it
 * from a total would make somebody's own profile disagree with their wallet.
 */
import { Injectable, Logger } from '@nestjs/common';

import { AppException } from '../common/errors.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertUsableAvatar, stripMetadata, ImageRejected } from './image.js';
import { timelineFor } from '../recognitions/recognition-visibility.js';
import { effectiveDate, yearsOfServiceOn } from '@kudora/shared';
import { AppConfigService } from '../config/config.service.js';
import type { Viewer } from '../recognitions/recognition-visibility.js';
import { CREDITED_COLUMNS, countedRecognitions, creditedTo } from '../recognitions/earned-total.js';

@Injectable()
export class ProfilesService {
  private readonly logger = new Logger(ProfilesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
  ) {}

  /**
   * One person's profile, as `viewer` is allowed to see it.
   *
   * A service account has no profile: it is a capability, not a colleague, and a
   * page saying "Café Counter has received 0 Kudos" is nonsense with a URL.
   */
  async profileOf(userId: string, viewer: Viewer) {
    const user = await this.prisma.db.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        samAccountName: true,
        displayName: true,
        title: true,
        avatarUrl: true,
        avatarSource: true,
        avatarUpdatedAt: true,
        hasDirectoryPhoto: true,
        isActive: true,
        isServiceAccount: true,
        joinedAt: true,
        joinedAtOverride: true,
        birthday: true,
        birthdayOverride: true,
        showBirthday: true,
        hideFromLeaderboard: true,
        dept: { select: { id: true, slug: true, name: true } },
        manager: { select: { id: true, displayName: true } },
      },
    });
    if (user === null || user.isServiceAccount) {
      throw new AppException('NOT_FOUND', 'No such person');
    }

    const isSelf = viewer.userId === user.id;

    /*
     * THE SEASON these two figures are labelled with.
     *
     * The card under them reads "Received this season" / "Given this season" and
     * the queries had no date bound at all, so both were all-time. Shared with
     * the leaderboard rather than written again here: a person's profile number
     * and their row on the board are the two figures somebody naturally compares,
     * and they have to be measured the same way to survive that comparison.
     */
    const counted = await countedRecognitions(this.prisma);

    const [received, given, badges, streak, timeline, tagRows] = await Promise.all([
      // Totals count EVERYTHING, private included. A private thank-you is still
      // money and still appreciation; excluding it would make this page disagree
      // with the wallet it describes — and with the leaderboard, which counts
      // private recognitions for the same reason.
      this.prisma.db.recognition.aggregate({
        where: { receiverId: user.id, ...counted },
        // Received counts the multiplier's top-up and subtracts what the pair cap
        // forfeited; GIVEN does neither. The receiver keeps the credited value the
        // cap let through, which is what their wallet says — and the sender is
        // credited with the face value they funded, not with a company top-up they
        // did not. Same split as the leaderboard.
        _sum: CREDITED_COLUMNS,
        _count: true,
      }),
      this.prisma.db.recognition.aggregate({
        where: { senderId: user.id, ...counted },
        _sum: { amount: true },
        _count: true,
      }),
      this.prisma.db.userBadge.findMany({
        where: { userId: user.id },
        orderBy: { awardedAt: 'desc' },
        include: { badge: true },
      }),
      this.prisma.db.streak.findUnique({ where: { userId: user.id } }),
      // THE filter. Composed, never rewritten.
      this.prisma.db.recognition.findMany({
        where: timelineFor(user.id, viewer),
        orderBy: { createdAt: 'desc' },
        take: 20,
        include: {
          sender: { select: { id: true, displayName: true, avatarUrl: true } },
          receiver: { select: { id: true, displayName: true, avatarUrl: true } },
          tags: { include: { tag: { select: { id: true, slug: true, label: true, color: true } } } },
        },
      }),
      this.prisma.db.recognitionTag.groupBy({
        by: ['tagId'],
        // Bounded too: "recognised for" describes the same season the figures
        // above do, or the bars would be a lifetime shape beside seasonal totals.
        where: { recognition: { receiverId: user.id, ...counted } },
        _count: { tagId: true },
      }),
    ]);

    const tags = await this.prisma.db.tag.findMany({
      where: { id: { in: tagRows.map((r) => r.tagId) } },
      select: { id: true, slug: true, label: true, color: true },
    });
    const tagById = new Map(tags.map((t) => [t.id, t]));

    // How many DIFFERENT colleagues have thanked them. A more honest measure of
    // reach than a total: one enthusiastic friend does not make somebody
    // well-regarded, and the pair cap exists for the same reason.
    const distinctSenders = await this.prisma.db.recognition.findMany({
      where: { receiverId: user.id, deletedAt: null },
      distinct: ['senderId'],
      select: { senderId: true },
    });

    const joinedAt = effectiveDate(user.joinedAt, user.joinedAtOverride) ?? user.joinedAt;
    const birthday = effectiveDate(user.birthday, user.birthdayOverride);

    return {
      user: {
        id: user.id,
        samAccountName: user.samAccountName,
        displayName: user.displayName,
        title: user.title,
        avatarUrl: user.avatarUrl,
        hasDirectoryPhoto: user.hasDirectoryPhoto,
        department: user.dept,
        manager: user.manager,
        isActive: user.isActive,
        joinedAt,
        // Shown on a profile only with permission, or to the person themselves.
        // The date is a fact about them, not about the company.
        birthday: user.showBirthday || isSelf ? birthday : null,
      },
      milestones: {
        yearsOfService: yearsOfServiceOn(joinedAt, new Date(), this.config.company.timezone),
        recognitionsReceived: received._count,
        recognitionsGiven: given._count,
        distinctColleagues: distinctSenders.length,
      },
      earned: creditedTo({
        amount: received._sum.amount ?? 0,
        bonusAmount: received._sum.bonusAmount ?? 0,
        forfeitedAmount: received._sum.forfeitedAmount ?? 0,
      }),
      given: given._sum.amount ?? 0,
      streak: streak === null ? null : { current: streak.currentMonths, longest: streak.longestMonths },
      badges,
      recognitions: timeline,
      tagMix: Object.fromEntries(
        tagRows
          .map((row) => [tagById.get(row.tagId)?.slug ?? row.tagId, row._count.tagId] as const)
          .sort((a, b) => b[1] - a[1]),
      ),
    };
  }

  // ── avatars ───────────────────────────────────────────────────────────────

  /**
   * Accepts an upload, having first proved it is an image and stripped it.
   *
   * `avatarSource` becomes UPLOAD, which is the flag the directory sync is forbidden
   * to overwrite. Everything else about this method is in image.ts; this is the part
   * that decides who owns the picture from now on.
   */
  async setAvatar(userId: string, body: Buffer) {
    let stored;
    try {
      const image = assertUsableAvatar(body);
      // `Uint8Array.from` rather than the Buffer itself: Prisma's Bytes input is
      // `Uint8Array<ArrayBuffer>`, and Node's Buffer is `Uint8Array<ArrayBufferLike>`
      // — which admits SharedArrayBuffer and so does not satisfy it.
      const bytes = Uint8Array.from(stripMetadata(body, image.format));
      stored = { image, bytes };
    } catch (error) {
      if (error instanceof ImageRejected) {
        throw new AppException('VALIDATION_FAILED', error.message);
      }
      throw error;
    }

    const contentType = stored.image.format === 'png' ? 'image/png' : 'image/jpeg';
    const now = new Date();

    await this.prisma.db.$transaction([
      this.prisma.db.userAvatar.upsert({
        where: { userId },
        create: {
          userId,
          contentType,
          bytes: stored.bytes,
          width: stored.image.width,
          height: stored.image.height,
          byteSize: stored.bytes.length,
        },
        update: {
          contentType,
          bytes: stored.bytes,
          width: stored.image.width,
          height: stored.image.height,
          byteSize: stored.bytes.length,
        },
      }),
      this.prisma.db.user.update({
        where: { id: userId },
        data: {
          avatarSource: 'UPLOAD',
          avatarUpdatedAt: now,
          // The URL carries a version so a changed picture is not served from a
          // cache that was told to keep the old one for a year.
          avatarUrl: `/api/v1/users/${userId}/avatar?v=${now.getTime()}`,
        },
      }),
    ]);

    this.logger.log(
      { userId, bytes: stored.bytes.length, stripped: body.length - stored.bytes.length },
      'Avatar uploaded',
    );

    return {
      avatarUrl: `/api/v1/users/${userId}/avatar?v=${now.getTime()}`,
      width: stored.image.width,
      height: stored.image.height,
      byteSize: stored.bytes.length,
      /** How much metadata was discarded — usually where the GPS was. */
      strippedBytes: body.length - stored.bytes.length,
    };
  }

  /**
   * Removes an upload and falls back to generated initials.
   *
   * Sets `avatarSource` to NONE rather than DIRECTORY even when the directory has a
   * photo: somebody deleting their picture is asking not to have one, and quietly
   * substituting the AD headshot they were replacing is the opposite of that.
   */
  async clearAvatar(userId: string): Promise<void> {
    await this.prisma.db.$transaction([
      this.prisma.db.userAvatar.deleteMany({ where: { userId } }),
      this.prisma.db.user.update({
        where: { id: userId },
        data: { avatarSource: 'NONE', avatarUrl: null, avatarUpdatedAt: new Date() },
      }),
    ]);
  }

  async avatarBytes(userId: string) {
    const avatar = await this.prisma.db.userAvatar.findUnique({ where: { userId } });
    if (avatar === null) throw new AppException('NOT_FOUND', 'No avatar');
    return avatar;
  }
}
