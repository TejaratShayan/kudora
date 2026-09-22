import { describe, expect, it } from 'vitest';

import { PeopleController } from '../../src/directory/people.controller.js';
import { ProfilesService } from '../../src/profiles/profiles.service.js';
import type { AppConfigService } from '../../src/config/config.service.js';
import { makeUser, prisma } from '../setup/db.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * Reported from production: a wallet reading 730 earned beside a "most
 * appreciated" row reading 620 for the same person.
 *
 * Two of the three causes were bugs. The board summed `amount` alone, leaving
 * out the tag multiplier's top-up that the WALLET is credited with — so
 * somebody thanked with a ×1.25 label counted the same as somebody thanked
 * without one. And it was headed "this season" while filtering no dates at all,
 * so it had been the all-time board since the first day.
 *
 * The third is not a bug and is asserted here so nobody "fixes" it: the two
 * figures measure different things and cannot be equal.
 */

const controller = (): PeopleController =>
  new PeopleController({ db: prisma } as unknown as PrismaService);

let counter = 0;

async function tagged(multiplierBps: number): Promise<string> {
  const slug = `lb-${process.pid}-${++counter}`;
  const row = await prisma.tag.create({
    data: { slug, label: { en: slug, fa: slug }, icon: 'flag', color: '#F2A93B', multiplierBps },
    select: { id: true },
  });
  return row.id;
}

async function thank(opts: {
  sender: string;
  receiver: string;
  amount: number;
  bonusAmount?: number;
  forfeitedAmount?: number;
  createdAt?: Date;
  visibility?: 'PUBLIC' | 'PRIVATE';
}): Promise<void> {
  const forfeited = opts.forfeitedAmount ?? 0;
  await prisma.recognition.create({
    data: {
      senderId: opts.sender,
      receiverId: opts.receiver,
      amount: opts.amount,
      bonusAmount: opts.bonusAmount ?? 0,
      forfeitedAmount: forfeited,
      spendableAmount: opts.amount + (opts.bonusAmount ?? 0) - forfeited,
      message: 'Something specific and true about what they actually did here.',
      visibility: opts.visibility ?? 'PUBLIC',
      ...(opts.createdAt === undefined ? {} : { createdAt: opts.createdAt }),
    },
  });
}

const rowFor = async (id: string): Promise<{ earned: number; given: number } | undefined> => {
  const board = await controller().leaderboard();
  return board.find((entry) => entry.user.id === id);
};

describe('most appreciated', () => {
  it('COUNTS THE TAG MULTIPLIER, which the wallet is credited with', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();
    await tagged(12_500);
    // 100 face value, 25 from the company pool — the receiver got 125.
    await thank({ sender: sender.id, receiver: receiver.id, amount: 100, bonusAmount: 25 });

    expect((await rowFor(receiver.id))?.earned).toBe(125);
  });

  it('but does NOT credit the sender with a top-up they did not fund', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();
    await thank({ sender: sender.id, receiver: receiver.id, amount: 100, bonusAmount: 25 });

    // The company pool paid the 25. Ranking the sender for it would be ranking
    // them for generosity that was not theirs.
    expect((await rowFor(sender.id))?.given).toBe(100);
  });

  /**
   * The other half of the reported gap, and the one that came back.
   *
   * Adding the multiplier fixed a board reading LOWER than the wallet. Leaving the
   * pair cap out of the same sum makes it read HIGHER: the cap forfeits the excess
   * above what one colleague can make spendable in a season, `PAIR_CAP_FORFEIT`
   * takes it straight back out of the earned balance, and a board that counts it is
   * ranking coins nobody has.
   */
  it('SUBTRACTS what the pair cap forfeited, which the wallet never received', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();
    // 100 face value, 25 from the pool, 40 of the 125 above the cap.
    await thank({
      sender: sender.id,
      receiver: receiver.id,
      amount: 100,
      bonusAmount: 25,
      forfeitedAmount: 40,
    });

    expect((await rowFor(receiver.id))?.earned).toBe(85);
  });

  it('still credits the SENDER with the face value they funded', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();
    await thank({
      sender: sender.id,
      receiver: receiver.id,
      amount: 100,
      bonusAmount: 25,
      forfeitedAmount: 40,
    });

    // The forfeit is the receiver's ceiling, not a refund — the sender gave 100.
    expect((await rowFor(sender.id))?.given).toBe(100);
  });

  it('leaves out a recognition from before the season started', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();
    const now = new Date();
    await prisma.season.create({
      data: {
        name: `S-${process.pid}-${++counter}`,
        startsAt: new Date(now.getTime() - 24 * 3600_000),
        endsAt: new Date(now.getTime() + 24 * 3600_000),
        isActive: true,
      },
    });

    await thank({ sender: sender.id, receiver: receiver.id, amount: 60 });
    await thank({
      sender: sender.id,
      receiver: receiver.id,
      amount: 999,
      createdAt: new Date(now.getTime() - 90 * 24 * 3600_000),
    });

    // The heading says "this season" and now the query agrees with it.
    expect((await rowFor(receiver.id))?.earned).toBe(60);

    await prisma.season.updateMany({ where: { isActive: true }, data: { isActive: false } });
  });

  /**
   * INCLUDES private recognitions, which reverses what this query did for its
   * whole life and is a deliberate product decision rather than a fix.
   *
   * A private recognition pays — "private" is about who can read the story, not
   * about whether the coins are real. Leaving them out ranked people by how
   * public their colleagues chose to be and understated anyone whose team
   * writes quietly. The board shows totals and never messages or senders, so
   * what it can reveal is that somebody was appreciated, which is the thing it
   * exists to say.
   */
  it('counts a private recognition, because a private recognition still pays', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();
    await thank({ sender: sender.id, receiver: receiver.id, amount: 40 });
    await thank({ sender: sender.id, receiver: receiver.id, amount: 200, visibility: 'PRIVATE' });

    expect((await rowFor(receiver.id))?.earned).toBe(240);
  });

  it('and credits the sender of one, on the generous side too', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();
    await thank({ sender: sender.id, receiver: receiver.id, amount: 75, visibility: 'PRIVATE' });

    // Both sides or neither: a sender whose kindness is quiet is still generous,
    // and counting one direction and not the other would make the two boards
    // disagree about the same transaction.
    expect((await rowFor(sender.id))?.given).toBe(75);
  });
});

/**
 * The profile and the leaderboard measure the same thing the same way.
 *
 * They are the two numbers somebody naturally compares — "my profile says 730,
 * the board says 620" is how this whole thread started — so a difference between
 * them has to come from what they are FOR, not from how they were written.
 */
describe('the profile agrees with the board', () => {
  it('counts the multiplier and private recognitions on both', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();

    await thank({ sender: sender.id, receiver: receiver.id, amount: 100, bonusAmount: 25 });
    await thank({ sender: sender.id, receiver: receiver.id, amount: 40, visibility: 'PRIVATE' });

    const profiles = new ProfilesService(
      { db: prisma } as unknown as PrismaService,
      { company: { timezone: 'Asia/Tehran' } } as unknown as AppConfigService,
    );
    const profile = await profiles.profileOf(receiver.id, { userId: receiver.id, isAdmin: false });
    const row = await rowFor(receiver.id);

    expect(profile.earned).toBe(165);
    expect(row?.earned).toBe(165);
  });

  it('and neither credits the sender with the pool-funded top-up', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();
    await thank({ sender: sender.id, receiver: receiver.id, amount: 100, bonusAmount: 25 });

    const profiles = new ProfilesService(
      { db: prisma } as unknown as PrismaService,
      { company: { timezone: 'Asia/Tehran' } } as unknown as AppConfigService,
    );
    const profile = await profiles.profileOf(sender.id, { userId: sender.id, isAdmin: false });

    expect(profile.given).toBe(100);
    expect((await rowFor(sender.id))?.given).toBe(100);
  });
});

/**
 * The season bound is shared, so it has to hold on BOTH surfaces or the two
 * numbers somebody compares start disagreeing again.
 */
describe('the season bound applies to the profile too', () => {
  it('leaves an older recognition out of both figures', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();
    const now = new Date();
    await prisma.season.create({
      data: {
        name: `S-${process.pid}-${++counter}`,
        startsAt: new Date(now.getTime() - 24 * 3600_000),
        endsAt: new Date(now.getTime() + 24 * 3600_000),
        isActive: true,
      },
    });

    await thank({ sender: sender.id, receiver: receiver.id, amount: 60 });
    await thank({
      sender: sender.id,
      receiver: receiver.id,
      amount: 999,
      createdAt: new Date(now.getTime() - 90 * 24 * 3600_000),
    });

    const profiles = new ProfilesService(
      { db: prisma } as unknown as PrismaService,
      { company: { timezone: 'Asia/Tehran' } } as unknown as AppConfigService,
    );
    const profile = await profiles.profileOf(receiver.id, { userId: receiver.id, isAdmin: false });

    expect(profile.earned).toBe(60);
    expect((await rowFor(receiver.id))?.earned).toBe(60);

    await prisma.season.updateMany({ where: { isActive: true }, data: { isActive: false } });
  });
});
