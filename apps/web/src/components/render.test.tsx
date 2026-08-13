/**
 * Put the UI store into Persian BEFORE the module graph loads.
 *
 * `useLocale` is a zustand selector, and zustand v5 serves
 * `useSyncExternalStore` its INITIAL state during a static render — so calling
 * `setState` from a test body changes nothing that `renderToStaticMarkup` can
 * see. The initial state is read from `localStorage` at module evaluation, and
 * `vi.hoisted` is the one hook that runs before imports, so this is where the
 * locale for these tests has to be decided.
 *
 * It matters because English is now the default, and these tests exist for the
 * Persian path specifically: the failure they catch is a component that only
 * works in the Latin code path.
 */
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
import { Avatar } from '@/components/Avatar';
import { Bidi } from '@/components/primitives/Bidi';
import { DateField } from '@/components/primitives/DateField';
import { Button } from '@/components/primitives/Button';
import { EmptyState } from '@/components/primitives/EmptyState';
import { TagChip } from '@/components/primitives/TagChip';
import { BalanceCard } from '@/components/shell/BalanceCard';
import { NotesDirection, LedgerDirection, BoardDirection } from '@/components/feed/directions';
import * as fx from '@/data/mock/fixtures';

/**
 * A rendering smoke test, without a DOM.
 *
 * `renderToStaticMarkup` is enough to catch the class of bug that matters most
 * before a browser is available: a component that throws, a hook that assumes
 * `window`, a missing translation key, a NaN in a style attribute. It cannot
 * test interaction — but it means "does a feed card render a Persian message"
 * is answered by `pnpm test` rather than by opening a browser.
 *
 * Rendered under `fa`, the primary locale, on purpose: the failure this most
 * often catches is a component that only works in the Latin code path.
 */
initI18n('fa');


const items = fx.recognitions.slice(0, 3);

describe('renders without a DOM', () => {
  it('Button: primary is the accent-strong / white pairing, never raw accent', () => {
    const html = renderToStaticMarkup(<Button variant="primary">بفرست</Button>);
    expect(html).toContain('bg-accent-strong');
    expect(html).toContain('text-on-accent');
    // The raw brand green under a small label is the pairing the tokens forbid.
    expect(html).not.toContain('bg-accent ');
  });

  it('Avatar falls back to a paired tint for a photoless Persian name', () => {
    const user = fx.users.find((u) => !u.avatarUrl);
    expect(user).toBeDefined();
    const html = renderToStaticMarkup(<Avatar user={user!} size={34} />);
    // Background and foreground arrive together from the theme — reading only
    // one is how an avatar ends up below AA without anyone noticing.
    expect(html).toContain('--k-avatar-');
    expect(html).toContain('-bg');
    expect(html).toContain('-fg');
    expect(html).toContain('role="img"');
  });

  it('TagChip derives colour from the slug, not from Tag.color', () => {
    const tag = fx.tags[0];
    expect(tag).toBeDefined();
    const html = renderToStaticMarkup(<TagChip tag={tag!} />);
    // The API sends hex in `color`; the chip must never paint with it directly.
    expect(html).toContain('--k-tag-');
    expect(html).not.toContain(tag!.color);
  });

  it('all three wall directions render the same Persian feed', () => {
    for (const Direction of [NotesDirection, LedgerDirection, BoardDirection]) {
      /**
       * A QueryClient, because a wall card now carries a reply thread and that
       * asks the cache whether the word list is loaded. Retry off and a fresh
       * client per render: this test asserts markup, never fetching.
       */
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const html = renderToStaticMarkup(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <Direction items={items} profileBase="/app/people" />
          </MemoryRouter>
        </QueryClientProvider>,
      );
      // The message is the product — whatever else a direction drops, it must
      // carry the sentence.
      expect(html).toContain(items[0]!.message.slice(0, 20));
    }
  });

  it('BalanceCard shows both balances in Persian digits', () => {
    const html = renderToStaticMarkup(<BalanceCard me={fx.meBundle} />);
    // ۳۴۰ᵏ — the giving balance, in the locale's own digits.
    expect(html).toContain('۳۴۰');
    expect(html).toContain('ᵏ');
  });

  it('DateField offers Persian months, never Gregorian ones', () => {
    const noop = (): void => undefined;
    const html = renderToStaticMarkup(<DateField value="2026-08-25" onChange={noop} />);
    // The screenshot that started this: a native date input rendering 08/25/2026
    // under a Persian label. Under `fa` the control must speak Shamsi.
    expect(html).toContain('مرداد');
    expect(html).toContain('اسفند');
    expect(html).not.toContain('August');
    // 25 Mordad 1405 is the same day as 2026-08-16 — the year shown is Jalali.
    expect(html).toContain('1405');
  });

  it('isolates a Latin name so the bidi algorithm cannot rearrange it', () => {
    const html = renderToStaticMarkup(<Bidi>Kaveh D.</Bidi>);
    // Rendered in a Persian paragraph WITHOUT this, the trailing full stop is
    // directionally neutral and moves to the left of the name: ".Kaveh D".
    expect(html).toBe('<bdi>Kaveh D.</bdi>');
  });

  it('EmptyState is an invitation, not an error', () => {
    const html = renderToStaticMarkup(
      <EmptyState title="هنوز چیزی نیست" body="اولین قدردانی را شما بفرستید." />,
    );
    expect(html).toContain('هنوز چیزی نیست');
    expect(html).not.toContain('text-danger');
  });
});
