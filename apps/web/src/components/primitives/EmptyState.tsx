import type { ReactNode } from 'react';

import { cn } from '@/lib/cn';
import { Button } from './Button';
import { NavIcon, hasNavIcon } from '@/components/shell/NavIcon';

interface EmptyStateProps {
  /**
   * A glyph name from the icon set — usually the SAME one the screen wears in
   * the sidebar.
   *
   * That repetition is the point. An empty wall showing the wall's own mark
   * says "this is the wall, and there is nothing on it yet"; a generic box or a
   * shrug says "something is missing" and leaves the reader to work out what.
   * `tone: 'alert'` is for the states that really are a failure — a graph that
   * would not load, a log this account may not read — and nothing else, because
   * an empty state is not an error (see below).
   */
  icon?: string;
  tone?: 'neutral' | 'alert';
  /** An arbitrary drawn mark, when a glyph from the set will not do. */
  visual?: ReactNode;
  title: string;
  body: string;
  actionLabel?: string;
  onAction?: () => void;
  secondaryLabel?: string;
  onSecondary?: () => void;
  className?: string;
}

/**
 * An empty state is an invitation to act (DESIGN.md §4), which in practice
 * means three things this component enforces:
 *
 *   1. it names the thing you could do, in the imperative, as a real button;
 *   2. it says what you have to do it with — the copy that fills `body` on the
 *      wall reads "you have 340ᵏ to give and it expires", not "no data";
 *   3. it never uses an error tone. Nothing is wrong; nothing has happened yet.
 */
export function EmptyState({
  icon,
  tone = 'neutral',
  visual,
  title,
  body,
  actionLabel,
  onAction,
  secondaryLabel,
  onSecondary,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center gap-4 px-6 py-12 text-center',
        'rounded-card border border-dashed border-line',
        className,
      )}
    >
      {icon !== undefined && hasNavIcon(icon) && (
        <span
          aria-hidden="true"
          className={cn(
            'grid size-12 place-items-center rounded-full',
            /*
             * Tinted, never grey. A grey circle on a dashed grey box is the
             * "nothing here / something broke" look this component exists to
             * avoid; the accent tint reads as a place waiting to be filled.
             */
            tone === 'alert' ? 'bg-warn-soft text-warn' : 'bg-accent-soft text-accent-strong',
          )}
        >
          <NavIcon name={icon} size={24} />
        </span>
      )}

      {visual && <div aria-hidden="true">{visual}</div>}

      <div className="flex max-w-[46ch] flex-col gap-2">
        <h2 className="text-lg font-semibold text-ink">{title}</h2>
        <p className="text-sm leading-relaxed text-muted">{body}</p>
      </div>

      {(actionLabel || secondaryLabel) && (
        <div className="flex flex-wrap items-center justify-center gap-2">
          {actionLabel && onAction && (
            <Button variant="primary" size="md" onClick={onAction}>
              {actionLabel}
            </Button>
          )}
          {secondaryLabel && onSecondary && (
            <Button variant="ghost" size="md" onClick={onSecondary}>
              {secondaryLabel}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
