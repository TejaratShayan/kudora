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

import { LEADERBOARD_RANGES, type LeaderboardRange } from '@kudora/shared';

import { initI18n } from '@/i18n';
import { qk } from '@/data/queries';
import * as fx from '@/data/mock/fixtures';
import LeaderboardPage from './LeaderboardPage';

initI18n('fa');

function render(range: LeaderboardRange): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // Seeded per range, which is also the assertion that the page asks for one:
  // a page still reading the old single key would render its loading skeleton.
  client.setQueryData(qk.leaderboardRange(range), fx.leaderboard);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <LeaderboardPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/**
 * Three windows, one board.
 *
 * The screen had a single heading that said "this season" over a query with no
 * date bound at all — a season board in name for its whole life. It has a real
 * season window now, and two calendar ones beside it.
 */
describe('the leaderboard tabs', () => {
  it('OFFERS ALL THREE, from the shared list rather than a copy of it', () => {
    const html = render('season');

    expect(LEADERBOARD_RANGES).toHaveLength(3);
    expect(html).toContain('role="tablist"');
    for (const label of ['ماه', 'سال', 'فصل']) {
      expect(html).toContain(`>${label}<`);
    }
  });

  it('marks exactly one selected, and it is the season by default', () => {
    const html = render('season');

    // Every existing link to this screen means the season; re-scoping them
    // silently would change what somebody already bookmarked.
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
    expect(html).toContain('این فصل');
  });

  it('SEEKS THE RANGE IT IS SHOWING — a season page reads the season cache', () => {
    // Seeding the wrong key leaves the page pending, which is what catches a
    // query key that forgot to carry the window.
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(qk.leaderboardRange('month'), fx.leaderboard);
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <LeaderboardPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // The default tab is the season, so a month-only cache renders no rows.
    expect(html).not.toContain(fx.leaderboard[0]!.user.displayName);
  });

  it('names the Shamsi calendar only where it is true', () => {
    // A configured season is not a calendar month, so the note would be a lie
    // under that tab. It is the default tab, which is why this is worth pinning.
    expect(render('season')).not.toContain('تقویم شمسی');
  });

  it('leaks no raw translation key', () => {
    const html = render('season');
    expect(html).not.toMatch(/leaderboard\.[a-zA-Z]/);
  });
});
