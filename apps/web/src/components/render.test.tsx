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
import { MobileBars } from '@/components/shell/MobileBars';
import { Sidebar } from '@/components/shell/Sidebar';
import { CompanyLockup } from '@/components/shell/CompanyMark';
import { LogRow, diff } from '@/routes/changelog/ChangeLogPage';
import type { AuditRow } from '@/data/types';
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
    const html = renderToStaticMarkup(<BalanceCard me={fx.meBundle} wallet={fx.meBundle.wallet} />);
    // ۳۴۰ᵏ — the giving balance, in the locale's own digits.
    expect(html).toContain('۳۴۰');
    expect(html).toContain('ᵏ');
  });

  /**
   * The card carries the number the LEADERBOARD ranks on, beside the one it
   * does not.
   *
   * Reported from production with a screenshot: an "EARNED" figure that did not
   * match the board. It never could — it is a spendable balance, which a
   * celebration grant raises without being a recognition and a redemption
   * lowers. The word was the bug. Both figures are on the card now, and the one
   * people compare is present and labelled as a season.
   */
  it('BalanceCard separates the spendable balance from what the board counts', () => {
    const wallet = fx.meBundle.wallet;
    expect(wallet).not.toBeNull();
    // The fixture keeps them different on purpose; equal ones would prove nothing.
    expect(wallet!.earnedThisSeason).not.toBe(wallet!.earnedBalance);

    const html = renderToStaticMarkup(<BalanceCard me={fx.meBundle} wallet={wallet} />);

    expect(html).toContain('برای خرج');
    expect(html).toContain('کسب‌شده در این فصل');
    // ۱٬۱۸۰ᵏ spendable and ۱٬۰۵۰ᵏ earned this season, both in Persian digits.
    expect(html).toContain('۱٬۱۸۰');
    expect(html).toContain('۱٬۰۵۰');
  });

  it('BalanceCard omits the season line for a bundle from an older API', () => {
    // A missing field must not render as zero: "nobody thanked you this season"
    // is a sentence this card should never say by accident.
    const { earnedThisSeason: _dropped, ...older } = fx.meBundle.wallet!;
    const html = renderToStaticMarkup(<BalanceCard me={fx.meBundle} wallet={older} />);

    expect(html).not.toContain('کسب‌شده در این فصل');
    expect(html).toContain('برای خرج');
  });

  /**
   * The white screen of 2026-08-19, as a test.
   *
   * `GET /me` returns `wallet: null` until the first allowance grant — for a
   * brand-new user, and for EVERY user on a deployment where no period has been
   * opened yet. The bundle type said the wallet was always there, so both shells
   * read `me.wallet.givingBalance` straight through and React Router caught
   * "Cannot read properties of null (reading 'givingBalance')" during render.
   * Not a degraded card: nothing rendered at all, for everyone at once.
   *
   * Both shells are asserted, because the crash was in the mobile one and the
   * desktop one had the identical unguarded read a file away.
   */
  it('the shells render before the first allowance grant', () => {
    const ungranted = { ...fx.meBundle, wallet: null, period: null };
    const shell = (node: React.ReactNode): string =>
      renderToStaticMarkup(
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter>{node}</MemoryRouter>
        </QueryClientProvider>,
      );

    for (const node of [
      <MobileBars key="m" panel="employee" groups={[]} title="Wall" me={ungranted} />,
      <Sidebar key="s" panel="employee" groups={[]} me={ungranted} />,
    ]) {
      const html = shell(node);
      // Rendered, and rendered without inventing a balance: a zero here would
      // read as "your allowance is spent" rather than "not granted yet".
      expect(html).not.toContain('ᵏ');
      expect(html.length).toBeGreaterThan(0);
    }
  });

  /**
   * Hiding the card entirely was the first fix for the null wallet, and it
   * answered "where are my balances?" with an empty sidebar. The card renders
   * either way now; what changes is that it says why it is empty.
   */
  it('the sidebar still shows the balances card before the first grant', () => {
    const ungranted = { ...fx.meBundle, wallet: null, period: null };
    const html = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <Sidebar panel="employee" groups={[]} me={ungranted} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // Both labels present, so the card is there…
    expect(html).toContain('برای بخشش');
    expect(html).toContain('برای خرج');
    // …with dashes rather than zeroes, and the reason underneath.
    expect(html).toContain('—');
    expect(html).toContain('هنوز سهمیه‌ای تخصیص نشده');
    expect(html).not.toContain('۰ᵏ');
  });

  it('DateField speaks Shamsi, never Gregorian', () => {
    const noop = (): void => undefined;
    const html = renderToStaticMarkup(<DateField value="2026-08-25" onChange={noop} />);

    /*
     * The screenshot that started this: a native date input rendering 08/25/2026
     * under a Persian label. Under `fa` the control must speak Shamsi.
     *
     * Asserted on the CLOSED trigger rather than on the month options, which is
     * where it used to look — the three selects are gone and the calendar lives
     * inside a popover that a static render never opens. The trigger is what
     * somebody actually sees first, so it is the better place to check anyway.
     */
    expect(html).toContain('شهریور');
    expect(html).not.toContain('August');
    // 2026-08-25 is 3 Shahrivar 1405, and the year shown is the Jalali one.
    expect(html).toMatch(/1405|۱۴۰۵/);
  });

  it('isolates a Latin name so the bidi algorithm cannot rearrange it', () => {
    const html = renderToStaticMarkup(<Bidi>Kaveh D.</Bidi>);
    // Rendered in a Persian paragraph WITHOUT this, the trailing full stop is
    // directionally neutral and moves to the left of the name: ".Kaveh D".
    expect(html).toBe('<bdi>Kaveh D.</bdi>');
  });

  it('EmptyState is an invitation, not an error', () => {
    const html = renderToStaticMarkup(
      <EmptyState icon="wall" title="هنوز چیزی نیست" body="اولین قدردانی را شما بفرستید." />,
    );
    expect(html).toContain('هنوز چیزی نیست');
    expect(html).not.toContain('text-danger');
    // The screen's own mark, tinted: an empty wall wearing the wall's glyph says
    // "this is the wall and nothing is on it", where a grey box says "broken".
    expect(html).toContain('<svg');
    expect(html).toContain('bg-accent-soft');
    expect(html).not.toContain('bg-warn-soft');
  });

  it('a change-log row reads as a sentence, with both sides of the change', () => {
    const row: AuditRow = {
      id: 'a1',
      action: 'admin.setting.changed',
      entityType: 'Setting',
      entityId: 'kudos.allowance.default',
      entityLabel: null,
      actor: { id: fx.users[0]!.id, displayName: fx.users[0]!.displayName, avatarUrl: null },
      onBehalfOfId: null,
      before: { value: 100, note: 'same' },
      after: { value: 120, note: 'same' },
      ip: '10.0.0.4',
      userAgent: 'vitest',
      createdAt: new Date().toISOString(),
    };

    const html = renderToStaticMarkup(<LogRow row={row} expanded onToggle={() => undefined} />);
    // Translated, not the raw dotted action string.
    expect(html).toContain('تنظیمی را تغییر داد');
    expect(html).not.toContain('admin.setting.changed');
    // Both numbers, which is the whole reason the writers record before AND after.
    expect(html).toContain('100');
    expect(html).toContain('120');
    // An unchanged field is noise on a screen read during an incident.
    expect(html).not.toContain('note');
  });

  it('a change-log row with no actor says so rather than showing a blank', () => {
    const row: AuditRow = {
      id: 'a2',
      action: 'auth.login.failed',
      entityType: 'User',
      entityId: null,
      entityLabel: null,
      // The interesting case: nobody was authenticated, and the username typed
      // may belong to nobody at all.
      actor: null,
      onBehalfOfId: null,
      before: null,
      after: { username: 'm.karimi', reason: 'bad_password' },
      ip: '192.168.1.9',
      userAgent: 'curl/8',
      createdAt: new Date().toISOString(),
    };

    const html = renderToStaticMarkup(<LogRow row={row} expanded={false} onToggle={() => undefined} />);
    expect(html).toContain('بدون حساب واردشده');
    expect(html).toContain('تلاش ناموفق برای ورود');
  });

  it('the company lockup names the company, and carries its dark-mode hook', () => {
    const html = renderToStaticMarkup(<CompanyLockup />);
    /*
     * The type is baked into the artwork, so `alt` is the only thing a screen
     * reader gets — an empty one (correct for a decorative image beside live
     * text) would make the company anonymous here.
     */
    expect(html).toContain('alt="تجارت شایان"');

    /*
     * Intrinsic dimensions, so the footer does not reflow as the image
     * decodes — and 24px rendered, which is the largest height the 69px source
     * stays sharp at on a 3× screen. Both are easy to "tidy up" into something
     * that looks the same on a desktop and soft on a phone.
     */
    expect(html).toContain('width="188"');
    expect(html).toContain('h-6');
  });

  it('the diff keeps a field that appears on only one side', () => {
    // Set for the first time, and cleared: both are changes somebody came to
    // see, and an intersection of the two key sets would hide exactly those.
    expect(diff({}, { birthdayOverride: '1994-06-02' })).toEqual([
      { key: 'birthdayOverride', before: '—', after: '1994-06-02' },
    ]);
    expect(diff({ reason: 'Away' }, {})).toEqual([{ key: 'reason', before: 'Away', after: '—' }]);
    expect(diff(null, null)).toEqual([]);
  });
});
