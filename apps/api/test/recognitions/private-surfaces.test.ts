import { describe, expect, it } from 'vitest';

import { PeopleController } from '../../src/directory/people.controller.js';
import { RecognitionsController } from '../../src/recognitions/recognitions.controller.js';
import { makeUser, prisma } from '../setup/db.js';
import type { Principal } from '../../src/auth/principal.service.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import type { RecognitionsService } from '../../src/recognitions/recognitions.service.js';

/**
 * The two halves of the rule, asserted together.
 *
 *   A private recognition COUNTS toward a rank, because it pays.
 *   A private recognition NEVER appears on the wall, in any scope, for anybody.
 *
 * They are tested in one file on purpose. The rule is a pair, the two halves
 * pull in opposite directions, and splitting them across suites is how one gets
 * changed while the other quietly stops being true.
 */

const asPrincipal = (id: string): Principal =>
  ({ user: { id, roles: ['EMPLOYEE'] } }) as unknown as Principal;

const feed = (): RecognitionsController =>
  new RecognitionsController(
    {} as unknown as RecognitionsService,
    { db: prisma } as unknown as PrismaService,
  );

const board = (): PeopleController =>
  new PeopleController({ db: prisma } as unknown as PrismaService);

interface Cast {
  sender: string;
  receiver: string;
  stranger: string;
  privateId: string;
  publicId: string;
  departmentId: string;
}

let counter = 0;

async function cast(): Promise<Cast> {
  const slug = `priv-${process.pid}-${++counter}`;
  const department = await prisma.department.create({
    data: { slug, name: { en: slug, fa: slug } },
    select: { id: true },
  });

  const sender = await makeUser();
  const receiver = await makeUser();
  const stranger = await makeUser();
  // All three in one department, so the "team" scope has something to return.
  for (const id of [sender.id, receiver.id, stranger.id]) {
    await prisma.user.update({ where: { id }, data: { departmentId: department.id } });
  }

  const make = async (visibility: 'PUBLIC' | 'PRIVATE', amount: number): Promise<string> => {
    const row = await prisma.recognition.create({
      data: {
        senderId: sender.id,
        receiverId: receiver.id,
        amount,
        spendableAmount: amount,
        message: `A ${visibility.toLowerCase()} thank you for something they actually did.`,
        visibility,
      },
      select: { id: true },
    });
    return row.id;
  };

  return {
    sender: sender.id,
    receiver: receiver.id,
    stranger: stranger.id,
    privateId: await make('PRIVATE', 90),
    publicId: await make('PUBLIC', 10),
    departmentId: department.id,
  };
}

describe('a private recognition counts toward a rank', () => {
  it('for the receiver', async () => {
    const c = await cast();
    const rows = await board().leaderboard();
    // 90 private + 10 public. Leaving the 90 out would rank people by how public
    // their colleagues chose to be.
    expect(rows.find((r) => r.user.id === c.receiver)?.earned).toBe(100);
  });

  it('and for the sender, on the generous side', async () => {
    const c = await cast();
    const rows = await board().leaderboard();
    expect(rows.find((r) => r.user.id === c.sender)?.given).toBe(100);
  });
});

describe('and never appears on the wall', () => {
  /** Every scope the route accepts, including the ones it does not recognise. */
  const SCOPES = [undefined, 'company', 'team', 'mentions', 'department', 'nonsense'] as const;

  it.each(SCOPES)('scope=%s hides it from a stranger', async (scope) => {
    const c = await cast();
    const page = await feed().feed(asPrincipal(c.stranger), undefined, '50', scope);
    const ids = page.items.map((item) => item.id);

    expect(ids).not.toContain(c.privateId);
  });

  /**
   * The party to it does not get to see it here either. Their own profile
   * timeline is where they read it — that surface uses visibleToViewer() and is
   * tested in privacy.test.ts. The WALL is a shared surface, and "only I can see
   * this row" is not a property a shared surface should have to carry.
   */
  it.each(SCOPES)('scope=%s hides it even from the receiver', async (scope) => {
    const c = await cast();
    const page = await feed().feed(asPrincipal(c.receiver), undefined, '50', scope);

    expect(page.items.map((item) => item.id)).not.toContain(c.privateId);
  });

  it.each(SCOPES)('scope=%s hides it even from the sender', async (scope) => {
    const c = await cast();
    const page = await feed().feed(asPrincipal(c.sender), undefined, '50', scope);

    expect(page.items.map((item) => item.id)).not.toContain(c.privateId);
  });

  it('still shows the public one, so the filter is not simply returning nothing', async () => {
    const c = await cast();
    const page = await feed().feed(asPrincipal(c.receiver), undefined, '50', 'mentions');

    // Without this, every assertion above would pass on a broken query.
    expect(page.items.map((item) => item.id)).toContain(c.publicId);
  });

  it('and the single-recognition route refuses it to a stranger', async () => {
    const c = await cast();

    await expect(feed().one(c.privateId, asPrincipal(c.stranger))).rejects.toThrow();
  });
});
