import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';

import { Bidi } from '@/components/primitives/Bidi';
import { cn } from '@/lib/cn';
import { Card } from '@/components/primitives/Card';
import { Avatar } from '@/components/Avatar';
import { Amount } from '@/components/primitives/Amount';
import { TagChip } from '@/components/primitives/TagChip';
import { FeedSkeleton } from '@/components/primitives/Skeleton';
import { EmptyState } from '@/components/primitives/EmptyState';
import { LoadFailed } from '@/app/ErrorBoundary';
import { useFeed } from '@/data/queries';
import { useLocale } from '@/stores/ui';
import { formatDateTime, formatRelativeTime } from '@/lib/format';
import type { RecognitionDto, UserSummary } from '@/data/types';

type View = 'table' | 'timeline' | 'graph';

/**
 * Recognition explorer.
 *
 * Table and timeline are implemented here. The GRAPH is deliberately not — it
 * is the payoff of this screen (slate canvas, marigold edges, node size = earned,
 * hover dims everything else to 15%) and it needs a force layout and the real
 * dataset to be anything other than a decoration. Shipping a fake graph would
 * be worse than shipping an honest "not yet": see the empty state, which says
 * what it will be rather than pretending it broke.
 *
 * Note what is NOT mirrored in RTL: the timeline's time axis. §6 lists clocks
 * and time-axis charts as explicitly exempt — time runs the same way in both
 * locales, and flipping it would be mirroring for its own sake.
 */
export default function ExplorerPage() {
  const { t } = useTranslation();
  const locale = useLocale();
  const [view, setView] = useState<View>('table');
  const feed = useFeed({ scope: 'company', limit: 50 });

  const items = feed.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <div className="page-shell max-w-5xl">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-ink">{t('explorer.title')}</h1>

        <div role="tablist" className="inline-flex rounded-pill border border-line p-0.5">
          {(['table', 'timeline', 'graph'] as const).map((value) => (
            <button
              key={value}
              role="tab"
              aria-selected={view === value}
              onClick={() => setView(value)}
              className={cn(
                'rounded-pill px-3 py-1.5 text-sm transition-colors',
                view === value ? 'bg-surface-alt font-medium text-ink' : 'text-muted hover:text-ink',
              )}
            >
              {t(`explorer.${value}`)}
            </button>
          ))}
        </div>
      </header>

      {feed.isPending && <FeedSkeleton count={3} />}
      {feed.isError && <LoadFailed onRetry={() => void feed.refetch()} />}

      {feed.isSuccess && view === 'table' && (
        <Card className="overflow-x-auto p-0">
          <table className="w-full min-w-[560px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-line text-xs text-muted-3">
                <th className="px-4 py-3 text-start font-medium">{t('explorer.colTo')}</th>
                <th className="px-4 py-3 text-start font-medium">{t('explorer.colMessage')}</th>
                <th className="px-4 py-3 text-start font-medium">{t('explorer.colTags')}</th>
                <th className="px-4 py-3 text-end font-medium">{t('explorer.colAmount')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-b border-line last:border-b-0">
                  <td className="px-4 py-3">
                    <Link to={`/people/${item.receiver.id}`} className="flex items-center gap-2">
                      <Avatar user={item.receiver} size={26} decorative />
                      <span className="truncate"><Bidi>{item.receiver.displayName}</Bidi></span>
                    </Link>
                  </td>
                  <td className="max-w-sm px-4 py-3">
                    <span dir="auto" className="line-clamp-2 block text-muted">{item.message}</span>
                  </td>
                  <td className="px-4 py-3">
                    <span className="flex flex-wrap gap-1">
                      {item.tags.map((tag) => (
                        <TagChip key={tag.id} tag={tag} />
                      ))}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-end">
                    <Amount value={item.amount + item.bonusAmount} tone="quiet" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {feed.isSuccess && view === 'timeline' && (
        <ol className="relative flex flex-col gap-4 ps-6">
          {/* The rail is on the leading edge, so it follows reading order; the
              ORDER of events does not flip, because time does not. */}
          <span className="absolute inset-y-0 start-2 w-px bg-border" aria-hidden="true" />
          {items.map((item) => (
            <li key={item.id} className="relative">
              <span
                aria-hidden="true"
                className="absolute -start-[18px] top-2 h-2 w-2 rounded-full bg-warn"
              />
              <Card className="p-4">
                <p className="flex flex-wrap items-center gap-2 text-sm">
                  <Avatar user={item.sender} size={22} decorative />
                  <span className="font-medium"><Bidi>{item.sender.displayName}</Bidi></span>
                  <span aria-hidden="true" className="text-muted-3">
                    →
                  </span>
                  <Avatar user={item.receiver} size={22} decorative />
                  <span className="font-medium"><Bidi>{item.receiver.displayName}</Bidi></span>
                  <time
                    dateTime={item.createdAt}
                    title={formatDateTime(item.createdAt, locale)}
                    className="ms-auto text-xs text-muted-3"
                  >
                    {formatRelativeTime(item.createdAt, locale)}
                  </time>
                </p>
                <p dir="auto" className="mt-2 text-sm text-muted">{item.message}</p>
              </Card>
            </li>
          ))}
        </ol>
      )}

      {view === 'graph' &&
        (items.length === 0 ? (
          <EmptyState
            icon="explorer"
            title={t('explorer.graph')}
            body={t('explorer.graphEmpty')}
          />
        ) : (
          <RelationshipGraph items={items} />
        ))}
    </div>
  );
}

/**
 * Who thanks whom, as a circle.
 *
 * ── Why a circle and not a force layout ──────────────────────────────────────
 *
 * The comment this replaces said the graph needed "a force layout and the real
 * dataset to be anything other than a decoration", and then rendered an empty
 * state whose body was `errors.loadFailedBody` — "the connection dropped or the
 * server said no". A deliberate not-yet was dressed as a failure, under an alert
 * icon, which is why it was reported as broken rather than as missing.
 *
 * A radial layout answers the same question with none of that. It is
 * deterministic — the same people land in the same places on every render, so
 * the picture is comparable between visits, which a physics simulation settling
 * differently each time is not. It needs no dependency, which matters on a
 * bundle that just had 17 kB of unused zod taken out of it. And at this size —
 * around seventy people and fifty recognitions — the crossings a force layout
 * would untangle are legible anyway.
 *
 * ── What it encodes ──────────────────────────────────────────────────────────
 *
 * Node size is what somebody RECEIVED, because the question the screen exists
 * for is who the appreciation flows toward. Edge width is the size of a single
 * recognition. Hovering dims everything unconnected to 12%, which is the one
 * interaction that turns a hairball into an answer.
 *
 * Not mirrored in RTL: a circle has no reading direction, so there is nothing
 * to flip. The labels inside it are `dir="auto"` like every other name here.
 */
function RelationshipGraph({ items }: { items: RecognitionDto[] }) {
  const { t } = useTranslation();
  const [focused, setFocused] = useState<string | null>(null);

  const { nodes, edges } = useMemo(() => {
    const received = new Map<string, number>();
    const people = new Map<string, UserSummary>();

    for (const item of items) {
      people.set(item.sender.id, item.sender);
      people.set(item.receiver.id, item.receiver);
      received.set(
        item.receiver.id,
        (received.get(item.receiver.id) ?? 0) + item.amount + item.bonusAmount,
      );
    }

    // Sorted by id — uuidv7, so this is join order: stable across renders and
    // across visits, which is the whole point of not using a simulation.
    const ordered = [...people.values()].sort((a, b) => a.id.localeCompare(b.id));
    const R = 190;
    const most = Math.max(1, ...received.values());

    const placed = ordered.map((person, index) => {
      const angle = (index / ordered.length) * Math.PI * 2 - Math.PI / 2;
      return {
        person,
        x: 250 + R * Math.cos(angle),
        y: 250 + R * Math.sin(angle),
        // Square-rooted: area reads as the quantity, and a linear radius makes
        // the largest node forty times the area of the smallest.
        r: 4 + 10 * Math.sqrt((received.get(person.id) ?? 0) / most),
      };
    });

    const byId = new Map(placed.map((node) => [node.person.id, node]));
    const drawn = items.flatMap((item) => {
      const from = byId.get(item.sender.id);
      const to = byId.get(item.receiver.id);
      if (from === undefined || to === undefined || from === to) return [];
      return [{ id: item.id, from, to, amount: item.amount + item.bonusAmount }];
    });

    return { nodes: placed, edges: drawn };
  }, [items]);

  const biggest = Math.max(1, ...edges.map((edge) => edge.amount));
  const connected = (id: string): boolean =>
    focused === null ||
    focused === id ||
    edges.some(
      (edge) =>
        (edge.from.person.id === focused && edge.to.person.id === id) ||
        (edge.to.person.id === focused && edge.from.person.id === id),
    );

  return (
    <figure className="card overflow-hidden px-2 py-2">
      <figcaption className="sr-only">{t('explorer.graphCaption')}</figcaption>
      <svg viewBox="0 0 500 500" className="h-auto w-full" role="img">
        {edges.map((edge) => {
          const lit =
            focused === null ||
            edge.from.person.id === focused ||
            edge.to.person.id === focused;
          return (
            <path
              key={edge.id}
              // Curved through the middle, so two people who thanked each other
              // do not draw one line on top of another.
              d={`M ${edge.from.x} ${edge.from.y} Q 250 250 ${edge.to.x} ${edge.to.y}`}
              fill="none"
              stroke="var(--color-accent)"
              strokeWidth={0.6 + 2.2 * (edge.amount / biggest)}
              opacity={lit ? 0.42 : 0.06}
            />
          );
        })}

        {nodes.map((node) => (
          <g
            key={node.person.id}
            opacity={connected(node.person.id) ? 1 : 0.12}
            onMouseEnter={() => setFocused(node.person.id)}
            onMouseLeave={() => setFocused(null)}
            className="cursor-pointer"
          >
            <circle cx={node.x} cy={node.y} r={node.r} fill="var(--color-accent-strong)" />
            {(focused === node.person.id || node.r > 8) && (
              <text
                x={node.x}
                y={node.y - node.r - 5}
                textAnchor="middle"
                // `<text>` takes no `dir`; the label is centred on its node, so
                // there is no edge for a direction to align against anyway.
                className="fill-ink text-[9px]"
              >
                {node.person.displayName}
              </text>
            )}
          </g>
        ))}
      </svg>
    </figure>
  );
}
