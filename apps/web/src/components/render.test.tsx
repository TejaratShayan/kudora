import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';

import { initI18n } from '@/i18n';
import { Avatar, AvatarPair } from '@/components/Avatar';
import { Button } from '@/components/primitives/Button';
import { EmptyState } from '@/components/primitives/EmptyState';
import { TagChip } from '@/components/primitives/TagChip';
import { CoinColumn } from '@/components/coin-column/CoinColumn';
import { FeedCard } from '@/components/feed/FeedCard';
import * as fx from '@/data/mock/fixtures';

/**
 * A rendering smoke test, without a DOM.
 *
 * `renderToStaticMarkup` is enough to catch the class of bug that matters most
 * before a browser is available: a component that throws, a hook that assumes
 * `window`, a missing translation key, a NaN in a style attribute. It cannot
 * test interaction — that is Playwright's job — but it means "does the feed
 * card render a Persian message and the coin column render twenty coins" is
 * answered by `pnpm test` rather than by opening a browser.
 */
initI18n('fa');

const recognition = fx.recognitions[0]!;

describe('renders without a DOM', () => {
  it('Button, in the one permitted marigold pairing', () => {
    const html = renderToStaticMarkup(<Button variant="primary">بفرست</Button>);
    expect(html).toContain('bg-marigold');
    expect(html).toContain('text-on-marigold');
  });

  it('Avatar falls back to initials for a photoless Persian name', () => {
    const user = fx.users.find((u) => !u.avatarUrl)!;
    const html = renderToStaticMarkup(<Avatar user={user} size={32} />);
    expect(html).toContain('--k-avatar-hue-');
    expect(html).toContain('role="img"');
  });

  it('Avatar uses the <img> path when the directory has a photo', () => {
    const user = fx.users.find((u) => u.avatarUrl)!;
    const html = renderToStaticMarkup(<Avatar user={user} size={32} />);
    expect(html).toContain('<img');
  });

  it('AvatarPair draws the marigold connector', () => {
    const html = renderToStaticMarkup(
      <AvatarPair sender={fx.users[0]!} receiver={fx.users[1]!} label="a to b" />,
    );
    expect(html).toContain('text-marigold');
  });

  it('CoinColumn draws twenty countable slots for a 500 allowance', () => {
    const html = renderToStaticMarkup(
      <CoinColumn scale="ambient" total={500} remaining={340} denomination={25} />,
    );
    // 13 whole + 1 partial filled, 6 empty — twenty slots either way.
    const filled = html.match(/coin-edge/g)?.length ?? 0;
    const empty = html.match(/coin-slot/g)?.length ?? 0;
    expect(filled + empty).toBe(20);
    expect(filled).toBe(14);
    expect(html).toContain('role="meter"');
    expect(html).toContain('aria-valuenow="340"');
  });

  it('CoinColumn moves held coins out of the stack', () => {
    const html = renderToStaticMarkup(
      <CoinColumn scale="interactive" total={500} remaining={500} held={50} denomination={25} />,
    );
    expect(html.match(/coin-edge/g)?.length).toBe(18);
  });

  it('FeedCard leads with the message and keeps the amount quiet', () => {
    // The card links to both profiles, so it needs router context — as it
    // always has in the app, and as the composer's live preview does too.
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <FeedCard recognition={recognition} />
      </MemoryRouter>,
    );
    expect(html).toContain('message-body');
    expect(html).toContain(recognition.message.slice(0, 24));
    expect(html).toContain('text-text-faint');
  });

  it('TagChip renders the Persian label for the fa locale', () => {
    const html = renderToStaticMarkup(<TagChip tag={fx.tags[0]!} />);
    expect(html).toContain(fx.tags[0]!.label.fa);
  });

  it('EmptyState offers an action rather than describing emptiness', () => {
    const html = renderToStaticMarkup(
      <EmptyState title="t" body="b" actionLabel="do it" onAction={() => undefined} />,
    );
    expect(html).toContain('do it');
  });
});
