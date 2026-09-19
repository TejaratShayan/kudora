import { describe, expect, it } from 'vitest';

import { PeopleController } from '../../src/directory/people.controller.js';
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
  createdAt?: Date;
  visibility?: 'PUBLIC' | 'PRIVATE';
}): Promise<void> {
  await prisma.recognition.create({
    data: {
      senderId: opts.sender,
      receiverId: opts.receiver,
      amount: opts.amount,
      bonusAmount: opts.bonusAmount ?? 0,
      spendableAmount: opts.amount + (opts.bonusAmount ?? 0),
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
   * NOT A BUG, and pinned so it does not get "fixed" into one.
   *
   * A private recognition pays — "private" is about who can read the story, not
   * about whether the coins are real — but the board is a public surface, and a
   * rank that moved on a private message tells the room the message exists. So
   * the wallet and the board are different quantities by design.
   */
  it('excludes a private recognition even though the wallet counts it', async () => {
    const sender = await makeUser();
    const receiver = await makeUser();
    await thank({ sender: sender.id, receiver: receiver.id, amount: 40 });
    await thank({ sender: sender.id, receiver: receiver.id, amount: 200, visibility: 'PRIVATE' });

    expect((await rowFor(receiver.id))?.earned).toBe(40);
  });
});
