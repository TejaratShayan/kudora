import { describe, expect, it } from 'vitest';

import { PeopleController } from '../../src/directory/people.controller.js';
import { RecognitionsController } from '../../src/recognitions/recognitions.controller.js';
import { createRecognition, makeUser, prisma } from '../setup/db.js';
import type { Principal } from '../../src/auth/principal.service.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import type { RecognitionsService } from '../../src/recognitions/recognitions.service.js';

/**
 * The whole private rule, asserted in one place.
 *
 *   It COUNTS toward a rank, because it pays.
 *   It appears on the wall of the two people in it, and NOBODY else's.
 *   The sender sees every recipient of their send; a recipient sees only
 *   themselves.
 *   It cannot be cheered.
 *
 * Together on purpose. The clauses pull against each other, and splitting them
 * across suites is how one gets changed while another quietly stops being true —
 * which has already happened twice in this file's short life.
 */

const asPrincipal = (id: string): Principal =>
  ({ user: { id, roles: ['EMPLOYEE'] } }) as unknown as Principal;

const feed = (): RecognitionsController =>
  new RecognitionsController(
    {} as unknown as RecognitionsService,
    { db: prisma } as unknown as PrismaService,
  );

const board = (): PeopleController =>
  new PeopleController({ db: prisma } as unknown as PrismaService, { company: { timezone: 'Asia/Tehran' } } as unknown as AppConfigService);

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
    const row = await createRecognition({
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

describe('and appears on the wall of the two people in it', () => {
  /** Every scope the route accepts, including the ones it does not recognise. */
  const SCOPES = [undefined, 'company', 'team', 'mentions', 'department', 'nonsense'] as const;

  it.each(SCOPES)('scope=%s hides it from a stranger', async (scope) => {
    const c = await cast();
    const page = await feed().feed(asPrincipal(c.stranger), undefined, '50', scope);

    expect(page.items.map((item) => item.id)).not.toContain(c.privateId);
  });

  it.each(SCOPES)('scope=%s shows it to the receiver', async (scope) => {
    const c = await cast();
    const page = await feed().feed(asPrincipal(c.receiver), undefined, '50', scope);

    expect(page.items.map((item) => item.id)).toContain(c.privateId);
  });

  it.each(SCOPES)('scope=%s shows it to the sender', async (scope) => {
    const c = await cast();
    const page = await feed().feed(asPrincipal(c.sender), undefined, '50', scope);

    expect(page.items.map((item) => item.id)).toContain(c.privateId);
  });

  /**
   * An administrator scrolling the wall is a colleague scrolling the wall.
   *
   * `visibleToViewer` opens everything to an admin for moderation, which is
   * right on a moderation screen and wrong here — so the wall has its own
   * filter that takes no notice of roles.
   */
  it('hides it from an administrator who is not party to it', async () => {
    const c = await cast();
    const admin = await makeUser({ roles: ['SUPER_ADMIN'] });
    await prisma.user.update({
      where: { id: admin.id },
      data: { departmentId: c.departmentId },
    });

    const page = await feed().feed(
      { user: { id: admin.id, roles: ['EMPLOYEE', 'SUPER_ADMIN'] } } as unknown as Principal,
      undefined,
      '50',
    );

    expect(page.items.map((item) => item.id)).not.toContain(c.privateId);
  });

  it('carries the visibility, so the card can render it quietly', async () => {
    const c = await cast();
    const page = await feed().feed(asPrincipal(c.receiver), undefined, '50');
    const row = page.items.find((item) => item.id === c.privateId);

    // Without this the client cannot tell the two apart, and a private
    // recognition would arrive looking exactly like a public one.
    expect(row?.visibility).toBe('PRIVATE');
  });
});

describe('a private send to several people', () => {
  interface Batch {
    sender: string;
    first: string;
    second: string;
    ids: string[];
  }

  async function privateBatch(): Promise<Batch> {
    const sender = await makeUser();
    const first = await makeUser();
    const second = await makeUser();
    const batch = await prisma.recognitionBatch.create({
      data: { senderId: sender.id, totalCost: 50, recipients: 2 },
      select: { id: true },
    });

    const ids: string[] = [];
    for (const receiver of [first.id, second.id]) {
      const row = await createRecognition({
        data: {
          senderId: sender.id,
          receiverId: receiver,
          batchId: batch.id,
          amount: 25,
          spendableAmount: 25,
          message: 'A quiet thank you to two people at once.',
          visibility: 'PRIVATE',
        },
        select: { id: true },
      });
      ids.push(row.id);
    }

    return { sender: sender.id, first: first.id, second: second.id, ids };
  }

  it('shows the SENDER every row, so their card names everyone they thanked', async () => {
    const b = await privateBatch();
    const page = await feed().feed(asPrincipal(b.sender), undefined, '50');
    const ids = page.items.map((item) => item.id);

    expect(ids).toContain(b.ids[0]);
    expect(ids).toContain(b.ids[1]);
  });

  /**
   * THE ASYMMETRY, and it needs no code: the filter returns rows where the
   * viewer is sender or receiver, so a recipient matches only their own. The
   * card they see names the sender and themselves, and nobody learns who else
   * was thanked.
   */
  it('shows a RECIPIENT only their own, so they never learn who else was thanked', async () => {
    const b = await privateBatch();
    const page = await feed().feed(asPrincipal(b.first), undefined, '50');
    const ids = page.items.map((item) => item.id);

    expect(ids).toContain(b.ids[0]);
    expect(ids).not.toContain(b.ids[1]);
  });
});

describe('and cannot be cheered', () => {
  it('the API refuses, not just the hidden button', async () => {
    const c = await cast();

    // A cheer is a public gesture — a count on a card, one more name attached to
    // a message meant for two — and there is no way to express it privately.
    await expect(
      feed().toggleReaction(c.privateId, { emoji: '🎉' }, asPrincipal(c.receiver)),
    ).rejects.toThrow(/cannot be cheered/i);
  });

  it('while a public one still can', async () => {
    const c = await cast();

    await expect(
      feed().toggleReaction(c.publicId, { emoji: '🎉' }, asPrincipal(c.receiver)),
    ).resolves.toBeDefined();
  });
});
