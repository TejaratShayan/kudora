import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';

import { Bidi } from '@/components/primitives/Bidi';
import { cn } from '@/lib/cn';
import { useLocale } from '@/stores/ui';
import { formatKudos, formatNumber, formatRelativeTime, numericFontClass } from '@/lib/format';
import { Avatar } from '@/components/Avatar';
import { Replies } from './Replies';
import { TagChip } from '@/components/primitives/TagChip';
import { tagInk } from '@/lib/tag-tint';
import { groupBatches } from './group-batches';
import type { RecognitionDto } from '@/data/types';

/**
 * Three ways to read the same feed.
 *
 * They are not three themes. Each answers a different question, and which one a
 * person wants depends entirely on why they opened the wall:
 *
 * Every message carries `dir="auto"`. The text is whatever a colleague typed —
 * Persian in an English interface, Latin in a Persian one, or both in one
 * sentence — and the block has to align from the side its OWN first strong
 * character implies. Aligning it with the page put Persian messages flush left
 * on the English wall, which reads as a layout fault rather than as language.
 *
 *   Notes   — "what happened?"  One card per recognition, the message set for
 *             reading, everything else deliberately quiet.
 *   Ledger  — "what happened today?"  Dense rows, timestamps aligned, scannable
 *             at a glance. This is the view a team lead uses on a Monday.
 *   Board   — "what does this place value?"  A masonry of short notes with the
 *             tags shouting rather than the amounts. Reads like a pin board.
 *
 * All three share one rule: THE AMOUNT IS SMALL AND QUIET. A wall of numbers
 * tells you nothing about a company; a wall of specifics tells you everything.
 */

export type WallDirection = 'notes' | 'ledger' | 'board';

interface DirectionProps {
  items: RecognitionDto[];
  /** Where a person's name links to. Absent in the HR panel, which is read-only. */
  profileBase?: string;
  onCheer?: (item: RecognitionDto) => void;
}

function PersonLink({
  name,
  userId,
  base,
}: {
  name: string;
  userId: string;
  base: string | undefined;
}) {
  if (base === undefined) return <span className="font-[650] text-ink">{name}</span>;
  return (
    <Link to={`${base}/${userId}`} className="font-[650] text-ink hover:underline">
      {name}
    </Link>
  );
}

/* ── A — Notes ───────────────────────────────────────────────────────────── */

export function NotesDirection({ items, profileBase, onCheer }: DirectionProps) {
  const { t } = useTranslation();
  const locale = useLocale();
  const mono = numericFontClass(locale);

  return (
    <ul className="flex flex-col gap-3">
      {groupBatches(items).map(({ lead: item, receivers, totalAmount }) => {
        const cheered = item.reactions.some((r) => r.mine);
        /*
         * A private recognition is on the wall of exactly the two people in it,
         * and it says so by looking different rather than by being explained.
         * The server decides who sees it — see wallVisibleTo — so reaching this
         * line at all means the viewer is party to it.
         */
        const isPrivate = item.visibility === 'PRIVATE';
        return (
          <li key={item.id}>
            <article
              className={cn(
                'wall-card px-6 py-5.5',
                // Quiet, not hidden: the card belongs here and should not
                // compete with the public ones around it for attention.
                isPrivate && 'bg-surface-head/60 text-muted',
              )}
            >
              <header className="flex items-start gap-2.75">
                <Avatar user={item.sender} size={34} decorative />
                <div className="min-w-0 flex-1">
                  <p className="text-base leading-[1.3] text-ink">
                    <PersonLink
                      name={item.sender.displayName}
                      userId={item.sender.id}
                      base={profileBase}
                    />{' '}
                    <span className="text-muted-3">{t('wall.thanked')}</span>{' '}
                    {/*
                      Every recipient of the SEND, not just this row's.
                      
                      One message to five colleagues is five recognitions — the
                      credit, the ledger entry and the anti-trading cap are all
                      per person — and used to be five identical cards stacked in
                      a column. `batchId` said which rows were one send and
                      nothing read it.
                    */}
                    {receivers.map((receiver, index) => (
                      <span key={receiver.id}>
                        {index > 0 && (
                          <span className="text-muted-3">
                            {index === receivers.length - 1 ? t('wall.and') : '، '}
                          </span>
                        )}
                        <PersonLink
                          name={receiver.displayName}
                          userId={receiver.id}
                          base={profileBase}
                        />
                      </span>
                    ))}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-3">
                    <time dateTime={item.createdAt}>
                      {formatRelativeTime(item.createdAt, locale)}
                    </time>
                  </p>
                </div>
                {/*
                  The amount, and the smallest type on the card. It sits at the
                  end of the header rather than beside the message so the eye
                  reaches the sentence first.
                */}
                {/* The whole send, not one share of it. */}
                <span className={cn('shrink-0 text-[12px] font-medium text-muted-3', mono)}>
                  <bdi>{formatKudos(totalAmount, locale)}</bdi>
                </span>
              </header>

              {isPrivate && (
                <p className="mt-2 text-xs font-semibold text-muted-3">
                  {t('wall.privateOnly')}
                </p>
              )}

              <p dir="auto" className="message-body mt-3.5">{item.message}</p>

              <footer className="mt-4 flex flex-wrap items-center gap-2">
                {item.tags.map((tag) => (
                  <TagChip key={tag.id} tag={tag} />
                ))}
                {/*
                  A cheer is a PUBLIC gesture — a count on a card, one more name
                  attached to a message meant for two — and there is no way to
                  express it privately. So the affordance does not exist on these
                  at all, and the API refuses one even if this button is
                  conjured back.
                */}
                {onCheer && !isPrivate && (
                  <button
                    type="button"
                    onClick={() => onCheer(item)}
                    aria-pressed={cheered}
                    className={cn(
                      'pressable ms-auto rounded-pill border px-3 py-1 text-xs font-semibold',
                      cheered
                        ? 'border-accent-line bg-accent-soft text-accent-strong'
                        : 'border-line text-muted-3 hover:text-ink',
                    )}
                  >
                    {t('wall.cheer')}
                    {item.reactionCount > 0 && (
                      <span className={mono}> · {formatNumber(item.reactionCount, locale)}</span>
                    )}
                  </button>
                )}
              </footer>

              {/* Every card, as asked — the thread is collapsed until opened, so
                  the wall stays a reading surface. */}
              <Replies recognitionId={item.id} count={item.commentCount} className="mt-3" />
            </article>
          </li>
        );
      })}
    </ul>
  );
}

/* ── B — Ledger ──────────────────────────────────────────────────────────── */

export function LedgerDirection({ items, profileBase }: DirectionProps) {
  const { t } = useTranslation();
  const locale = useLocale();
  const mono = numericFontClass(locale);

  return (
    <div className="card overflow-hidden">
      <ul>
        {items.map((item, i) => (
          <li
            key={item.id}
            className={cn('flex gap-3.5 px-4.5 py-3.5', i > 0 && 'border-t border-line-soft')}
          >
            {/*
              A fixed column for the timestamp, so the rows align into a spine.
              That alignment IS the ledger direction — without it this is just a
              list with small text.
            */}
            <time
              dateTime={item.createdAt}
              className={cn('w-11 shrink-0 pt-0.5 text-xs text-muted-3', mono)}
            >
              {formatRelativeTime(item.createdAt, locale)}
            </time>

            <div className="min-w-0 flex-1">
              <p className="text-sm text-muted">
                <PersonLink
                  name={item.sender.displayName}
                  userId={item.sender.id}
                  base={profileBase}
                />
                <span className="mx-1 text-muted-3">→</span>
                <PersonLink
                  name={item.receiver.displayName}
                  userId={item.receiver.id}
                  base={profileBase}
                />
                {item.tags.length > 0 && (
                  <span className="text-muted-3">
                    {' · '}
                    {item.tags.map((tag) => tag.label[locale] || tag.label.en).join(' · ')}
                  </span>
                )}
              </p>
              <p dir="auto" className="mt-0.5 text-md text-ink">{item.message}</p>
            </div>

            <span
              className={cn('shrink-0 self-center text-base font-semibold text-accent-strong', mono)}
            >
              <bdi>{formatKudos(item.amount, locale)}</bdi>
            </span>
          </li>
        ))}
      </ul>
      <p className="sr-only">{t('wall.ledgerHint')}</p>
    </div>
  );
}

/* ── C — Board ───────────────────────────────────────────────────────────── */

/**
 * Four warm paper tints, rotated by position. Nothing is encoded in them —
 * they exist so a wall of short notes reads as a pin board rather than as a
 * table with the lines removed.
 */
/**
 * Four barely-different paper shades, so a board of cards reads as pinned notes
 * rather than a table. They are CSS variables rather than literals because the
 * dark theme needs four equally-close DARK shades — four near-whites on a dark
 * board would be four glowing rectangles.
 */
const BOARD_TINTS = [
  'var(--k-board-0)',
  'var(--k-board-1)',
  'var(--k-board-2)',
  'var(--k-board-3)',
];

export function BoardDirection({ items, profileBase }: DirectionProps) {
  const locale = useLocale();
  const mono = numericFontClass(locale);

  return (
    // CSS multi-column rather than a grid: a masonry of variable-height notes is
    // exactly what `columns` does natively, and a JS masonry would reflow on
    // every font swap.
    <div className="[column-gap:12px] sm:columns-2">
      {items.map((item, i) => (
        <article
          key={item.id}
          className="mb-3 break-inside-avoid rounded-panel border border-line p-4.5"
          style={{ background: BOARD_TINTS[i % BOARD_TINTS.length] }}
        >
          {item.tags.length > 0 && (
            <p className="mb-2 flex flex-wrap gap-2">
              {item.tags.map((tag) => (
                <span
                  key={tag.id}
                  className="text-2xs font-bold tracking-[0.06em] uppercase"
                  style={{ color: tagInk(tag.slug) }}
                >
                  {tag.label[locale] || tag.label.en}
                </span>
              ))}
            </p>
          )}

          <p dir="auto" className="text-[16px] leading-[1.5] text-ink-strong">{item.message}</p>

          <footer className="mt-3.5 flex items-center gap-2">
            <Avatar user={item.sender} size={22} decorative />
            <span className="min-w-0 flex-1 truncate text-xs text-muted-2">
              <PersonLink
                name={item.sender.displayName}
                userId={item.sender.id}
                base={profileBase}
              />
              <span className="mx-1 text-muted-3">→</span>
              <Bidi>{item.receiver.displayName}</Bidi>
            </span>
            <span className={cn('shrink-0 text-xs text-muted-3', mono)}>
              <bdi>{formatKudos(item.amount, locale)}</bdi>
            </span>
          </footer>
        </article>
      ))}
    </div>
  );
}
