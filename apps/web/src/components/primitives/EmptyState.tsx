import type { ReactNode } from 'react';

import { cn } from '@/lib/cn';
import { Button } from './Button';

interface EmptyStateProps {
  /** A drawn mark, not a shrug emoji. Optional but usually the coin column. */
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
        'rounded-card border border-dashed border-border',
        className,
      )}
    >
      {visual && <div aria-hidden="true">{visual}</div>}

      <div className="flex max-w-[46ch] flex-col gap-2">
        <h2 className="text-lg font-semibold text-text">{title}</h2>
        <p className="text-sm leading-relaxed text-text-muted">{body}</p>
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
