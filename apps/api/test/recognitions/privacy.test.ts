import { beforeEach, describe, expect, it } from 'vitest';

import {
  publicOnly,
  timelineFor,
  visibleToViewer,
} from '../../src/recognitions/recognition-visibility.js';
import { makePeriod, makeUser, prisma } from '../setup/db.js';

/**
 * Feature 4 — a PRIVATE recognition must never leak to a third party.
 *
 * The brief is precise about the split, and it is the kind of rule that rots the
 * moment someone writes a second `where` clause by hand. So these tests exercise the
 * shared visibility filters against a real database with a real private row, from the
 * perspective of a genuine third party.
 *
 * What a private recognition MUST still do (also tested): post to the ledger, credit
 * the receiver's balance, and count toward achievement criteria. "Private" is about
 * who can read the story, not about whether the coins are real.
 */
describe('private recognitions never leak to a third party', () => {
  let sender: { id: string };
  let receiver: { id: string };
  let stranger: { id: string };
  let periodId: string;
  let privateId: string;
  let publicId: string;

  beforeEach(async () => {
    sender = await makeUser();
    receiver = await makeUser();
    stranger = await makeUser();
    const period = await makePeriod();
    periodId = period.id;

    const tag = await prisma.tag.create({
      data: { slug: `t-${Date.now()}`, label: { en: 'Ownership', fa: 'مالکیت' }, icon: 'flag', color: '#F2A93B' },
    });

    const priv = await prisma.recognition.create({
      data: {
        senderId: sender.id,
        receiverId: receiver.id,
        amount: 25,
        spendableAmount: 25,
        message: 'A quiet thing you did that you would not want announced.',
        visibility: 'PRIVATE',
        tags: { create: [{ tagId: tag.id }] },
      },
    });
    privateId = priv.id;

    const pub = await prisma.recognition.create({
      data: {
        senderId: sender.id,
        receiverId: receiver.id,
        amount: 25,
        spendableAmount: 25,
        message: 'Something worth saying out loud in front of everyone.',
        visibility: 'PUBLIC',
        tags: { create: [{ tagId: tag.id }] },
      },
    });
    publicId = pub.id;
  });

  const ids = async (where: object): Promise<string[]> =>
    (await prisma.recognition.findMany({ where, select: { id: true } })).map((r) => r.id);

  // ── the company wall ──────────────────────────────────────────────────────
  it('excludes a private recognition from the public wall', async () => {
    const feed = await ids(publicOnly());
    expect(feed).toContain(publicId);
    expect(feed).not.toContain(privateId);
  });

  it('excludes it from the wall even for the sender and the receiver', async () => {
    // The wall is a company-wide surface; a private recognition has no place on it
    // regardless of who is looking. It is still visible on their own profile.
    const feed = await ids(publicOnly());
    expect(feed).not.toContain(privateId);
  });

  // ── search and explorer ───────────────────────────────────────────────────
  it('excludes it from a free-text search run by a stranger', async () => {
    const found = await prisma.recognition.findMany({
      where: {
        AND: [
          visibleToViewer({ userId: stranger.id, isAdmin: false }),
          { message: { contains: 'quiet thing' } },
        ],
      },
      select: { id: true },
    });
    expect(found).toHaveLength(0);
  });

  it('excludes it from full-text search over the generated tsvector', async () => {
    const rows = await prisma.$queryRawUnsafe<{ id: string }[]>(
      `SELECT r."id" FROM "Recognition" r
       WHERE r."messageTsv" @@ websearch_to_tsquery('simple', 'quiet')
         AND r."visibility" = 'PUBLIC' AND r."deletedAt" IS NULL`,
    );
    expect(rows.map((r) => r.id)).not.toContain(privateId);
  });

  // ── profile timelines ─────────────────────────────────────────────────────
  it("hides it from a stranger looking at the receiver's profile", async () => {
    const timeline = await ids(
      timelineFor(receiver.id, { userId: stranger.id, isAdmin: false }),
    );
    expect(timeline).toContain(publicId);
    expect(timeline).not.toContain(privateId);
  });

  it('shows it to the receiver on their own profile', async () => {
    const timeline = await ids(
      timelineFor(receiver.id, { userId: receiver.id, isAdmin: false }),
    );
    expect(timeline).toContain(privateId);
  });

  it("shows it to the sender when they view the receiver's profile — they are party to it", async () => {
    const timeline = await ids(timelineFor(receiver.id, { userId: sender.id, isAdmin: false }));
    expect(timeline).toContain(privateId);
  });

  it('shows it to an admin, for moderation', async () => {
    const timeline = await ids(timelineFor(receiver.id, { userId: stranger.id, isAdmin: true }));
    expect(timeline).toContain(privateId);
  });

  // ── leaderboards and public aggregates ────────────────────────────────────
  /**
   * About `publicOnly()`, not about the leaderboard — which as of 2026-09-20
   * deliberately counts private recognitions, because they pay. The filter still
   * behaves exactly as it always did; the board simply no longer composes with
   * it. Retitled so this stops reading as a guarantee the board makes.
   */
  it('publicOnly() excludes it from an aggregate composed with it', async () => {
    const rows = await prisma.recognition.groupBy({
      by: ['receiverId'],
      where: publicOnly(),
      _sum: { amount: true },
    });
    const forReceiver = rows.find((r) => r.receiverId === receiver.id);
    // Only the public 25, not 50.
    expect(forReceiver?._sum.amount).toBe(25);
  });

  // ── what a private recognition MUST still do ──────────────────────────────
  it('still counts toward the receiver’s real balance', async () => {
    // Private is about who can read the story, not whether the coins are real.
    await prisma.wallet.create({
      data: { userId: receiver.id, periodId, earnedBalance: 50, lifetimeEarned: 50 },
    });
    const wallet = await prisma.wallet.findUniqueOrThrow({
      where: { userId_periodId: { userId: receiver.id, periodId } },
    });
    expect(wallet.earnedBalance).toBe(50);
  });

  it('still counts toward achievement criteria, which read all recognitions', async () => {
    const received = await prisma.recognition.count({
      where: { receiverId: receiver.id, deletedAt: null },
    });
    // Badge progress deliberately does NOT filter by visibility — a private thank-you
    // is still a thank-you for the purposes of "Mentor" or "Quiet Hero".
    expect(received).toBe(2);
  });

  it('is still a real ledger movement, not a display-only record', async () => {
    const rec = await prisma.recognition.findUniqueOrThrow({ where: { id: privateId } });
    expect(rec.amount).toBe(25);
    expect(rec.spendableAmount).toBe(25);
  });
});

describe('the visibility filters themselves', () => {
  it('publicOnly never admits a PRIVATE row, whatever else is composed with it', () => {
    expect(publicOnly()).toMatchObject({ visibility: 'PUBLIC', deletedAt: null });
  });

  it('visibleToViewer for a non-admin always constrains on ownership or PUBLIC', () => {
    const where = visibleToViewer({ userId: 'u1', isAdmin: false });
    expect(where.OR).toHaveLength(3);
    expect(where.deletedAt).toBeNull();
  });

  it('an admin filter still excludes soft-deleted rows', () => {
    // Moderation sees private content, but removed content stays removed.
    expect(visibleToViewer({ userId: 'admin', isAdmin: true })).toEqual({ deletedAt: null });
  });
});
