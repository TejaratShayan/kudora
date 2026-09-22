import { describe, expect, it } from 'vitest';

import { mockClient } from './client';
import { notifications as fixtures } from './fixtures';

/**
 * The mock served the notification fixtures in the order they were DECLARED.
 *
 * Which is not an order: the array runs 9 hours ago, 7 hours ago, 20 hours ago,
 * so the page put an older item above a newer one and then buried a third below
 * both. Anybody running the app against the mock saw a list that had plainly not
 * been sorted, and the real API — which had a sorting bug of its own — was not
 * the thing they were looking at.
 *
 * The fixtures stay out of order on purpose, so this is testing the sort rather
 * than the fixture.
 */
describe('the mock serves notifications in the order the API does', () => {
  it('KEEPS THE FIXTURES UNSORTED, or the rest of this proves nothing', () => {
    const created = fixtures.map((n) => Date.parse(n.createdAt));
    const isDescending = created.every((at, i) => i === 0 || created[i - 1]! >= at);
    expect(isDescending).toBe(false);
  });

  it('puts the unread first, each group newest first', async () => {
    const list = await mockClient.getNotifications();

    const firstRead = list.findIndex((n) => n.readAt !== null);
    const unread = firstRead === -1 ? list : list.slice(0, firstRead);
    const read = firstRead === -1 ? [] : list.slice(firstRead);

    // Nothing unread hiding below something read.
    expect(unread.every((n) => n.readAt === null)).toBe(true);
    expect(read.every((n) => n.readAt !== null)).toBe(true);

    for (const group of [unread, read]) {
      const at = group.map((n) => Date.parse(n.createdAt));
      expect(at.every((t, i) => i === 0 || at[i - 1]! >= t)).toBe(true);
    }
  });

  it('returns every fixture, having only reordered them', async () => {
    const list = await mockClient.getNotifications();
    expect(new Set(list.map((n) => n.id))).toEqual(new Set(fixtures.map((n) => n.id)));
  });
});
