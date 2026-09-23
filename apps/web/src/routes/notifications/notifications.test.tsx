/** Persian first, decided before the module graph loads — see `render.test.tsx`. */
vi.hoisted(() => {
  const store = new Map([['kudora.locale', 'fa']]);
  globalThis.localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  };
});

import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

import { initI18n } from '@/i18n';
import { qk } from '@/data/queries';
import * as fx from '@/data/mock/fixtures';
import NotificationsPage from './NotificationsPage';
import type { NotificationDto } from '@/data/types';

initI18n('fa');

function render(items: NotificationDto[]): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(qk.notifications, items);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <NotificationsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/**
 * Being told what you were given.
 *
 * A celebration grant is company money that arrives unannounced: no colleague
 * sent it, it is in no feed, and it credits the earned wallet without being a
 * recognition — so it moves a balance and not a leaderboard row. Somebody who is
 * not told is left with a number that changed for no visible reason, which is
 * how this reaches support as "the balances are wrong".
 *
 * Both sentences used to omit the amount, and the anniversary one was in the
 * wrong tense entirely: "a work anniversary of yours is coming up", written at
 * the moment the coins were paid.
 */
describe('a celebration notification', () => {
  const birthday = fx.notifications.find((n) => n.type === 'BIRTHDAY');
  const anniversary = fx.notifications.find((n) => n.type === 'ANNIVERSARY');

  it('has fixtures for both, so nothing below passes vacuously', () => {
    expect(birthday).toBeDefined();
    expect(anniversary).toBeDefined();
  });

  it('SAYS HOW MANY KUDOS ARRIVED, in the locale’s own digits', () => {
    const html = render([birthday!, anniversary!]);

    // ۱۰۰ᵏ and ۱۷۵ᵏ — the amounts from the payload, not a vague "there are Kudos".
    expect(html).toContain('۱۰۰ᵏ');
    expect(html).toContain('۱۷۵ᵏ');
  });

  it('is written in the past tense, because the coins are already there', () => {
    const html = render([anniversary!]);
    // The old sentence announced something that had not happened yet.
    expect(html).not.toContain('نزدیک است');
  });

  it('falls back to a sentence with no number when the payload has none', () => {
    const html = render([{ ...birthday!, payload: {} }]);

    expect(html).toContain('تولدتان مبارک');
    // Never "undefinedᵏ", and never a zero standing in for a missing fact.
    expect(html).not.toContain('undefined');
    expect(html).not.toContain('۰ᵏ');
  });

  it('leaks no raw translation key for any type the API can raise', () => {
    const html = render(fx.notifications);
    expect(html).not.toMatch(/notifications\.kind\./);
    // …and none of them fell through to "something happened".
    expect(html).not.toContain('اتفاقی افتاد');
  });
});
