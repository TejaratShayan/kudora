import { describe, expect, it } from 'vitest';

import { NotificationsController } from '../../src/profiles/notifications.controller.js';
import { makeUser, prisma } from '../setup/db.js';
import type { Principal } from '../../src/auth/principal.service.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * The order of the notification list.
 *
 * It was `[{ readAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'desc' }]`,
 * which puts the unread on top and then sorts everything else BY WHEN IT WAS
 * READ, oldest first — `createdAt` only ever broke ties between rows sharing an
 * identical `readAt`.
 *
 * Reading is a bulk act here: `POST /notifications/read` stamps one timestamp
 * across everything outstanding, so every visit leaves a batch sharing a
 * `readAt`. The batches then came back oldest-first with each one internally
 * newest-first, which is why the page read as though nothing had sorted it.
 */

const controller = (): NotificationsController =>
  new NotificationsController({ db: prisma } as unknown as PrismaService);

const asPrincipal = (id: string): Principal => ({ user: { id } }) as unknown as Principal;

const hoursAgo = (h: number): Date => new Date(Date.now() - h * 3600_000);

async function notify(opts: {
  userId: string;
  createdAt: Date;
  readAt?: Date | null;
}): Promise<string> {
  const row = await prisma.notification.create({
    data: {
      userId: opts.userId,
      type: 'RECOGNITION_RECEIVED',
      payload: { senderName: 'Someone', amount: 25 },
      createdAt: opts.createdAt,
      readAt: opts.readAt ?? null,
    },
    select: { id: true },
  });
  return row.id;
}

describe('notifications come back in a usable order', () => {
  it('PUTS THE UNREAD FIRST, THEN THE REST NEWEST FIRST', async () => {
    const user = await makeUser();

    // Written out of order, so the query is what puts them right.
    const oldUnread = await notify({ userId: user.id, createdAt: hoursAgo(9) });
    const newUnread = await notify({ userId: user.id, createdAt: hoursAgo(2) });
    // Read in this morning's visit, though it is the older of the two.
    const readRecently = await notify({
      userId: user.id,
      createdAt: hoursAgo(30),
      readAt: hoursAgo(1),
    });
    // Read a week ago, and older still.
    const readLongAgo = await notify({
      userId: user.id,
      createdAt: hoursAgo(200),
      readAt: hoursAgo(168),
    });

    const list = await controller().list(asPrincipal(user.id));

    expect(list.map((n) => n.id)).toEqual([newUnread, oldUnread, readRecently, readLongAgo]);
  });

  it('does not let an old visit float above a recent one', async () => {
    const user = await makeUser();

    // Two visits, each stamping its own batch — the shape that made the list
    // look unsorted, because the batches came back in the order they were read.
    const lastWeek = hoursAgo(168);
    const earlier = await notify({ userId: user.id, createdAt: hoursAgo(200), readAt: lastWeek });
    const alsoEarlier = await notify({ userId: user.id, createdAt: hoursAgo(190), readAt: lastWeek });

    const today = hoursAgo(1);
    const recent = await notify({ userId: user.id, createdAt: hoursAgo(5), readAt: today });

    const list = await controller().list(asPrincipal(user.id));

    expect(list.map((n) => n.id)).toEqual([recent, alsoEarlier, earlier]);
  });

  it('shows one person their own notifications and no one another has', async () => {
    const mine = await makeUser();
    const theirs = await makeUser();
    const forMe = await notify({ userId: mine.id, createdAt: hoursAgo(1) });
    await notify({ userId: theirs.id, createdAt: hoursAgo(1) });

    const list = await controller().list(asPrincipal(mine.id));
    expect(list.map((n) => n.id)).toEqual([forMe]);
  });

  it('caps the list, keeping the newest unread', async () => {
    const user = await makeUser();
    for (let i = 0; i < 55; i++) {
      await notify({ userId: user.id, createdAt: hoursAgo(i + 1) });
    }
    // One read row, which must not displace an unread one at the boundary.
    await notify({ userId: user.id, createdAt: hoursAgo(2), readAt: hoursAgo(1) });

    const list = await controller().list(asPrincipal(user.id));
    expect(list).toHaveLength(50);
    expect(list.every((n) => n.readAt === null)).toBe(true);
  });
});
