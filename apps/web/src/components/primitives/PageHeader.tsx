import type { ReactNode } from 'react';

import { cn } from '@/lib/cn';

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  /** The screen's one primary action, if it has one. Most do not. */
  action?: ReactNode;
  /** The wall's title is the largest in the app; everything else is a step down. */
  size?: 'lg' | 'md';
  className?: string;
}

/**
 * Every screen opens the same way: a title, a sentence saying what this is, and
 * at most one action.
 *
 * The subtitle is capped at a 46ch measure rather than left to fill the column.
 * These sentences are the only prose in the interface that explains the product
 * to somebody who has not used it before, and a subtitle running the full width
 * of a 1100px panel is a subtitle nobody reads.
 */
export function PageHeader({
  title,
  subtitle,
  action,
  size = 'md',
  className,
}: PageHeaderProps) {
  return (
    <header className={cn('flex flex-wrap items-start justify-between gap-4', className)}>
      <div className="min-w-0">
        {/*
          The two title weights are not the same, and the difference is not a
          rounding error in the mock: the Wall and the Counter — the two screens
          somebody stares at all day — are set at 750, and every other screen
          title is 700. Figtree is a 300–900 variable face, so the half-step is
          a real weight rather than a synthesised one.
        */}
        <h1
          className={cn(
            'text-ink',
            size === 'lg'
              ? 'text-5xl font-[750] tracking-[-0.03em]'
              : 'text-4xl font-bold tracking-[-0.025em]',
          )}
        >
          {title}
        </h1>
        {subtitle && <p className="mt-1.5 max-w-[46ch] text-[14px] text-muted">{subtitle}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </header>
  );
}

/**
 * A heading inside a screen, at one of two ranks.
 *
 * `heading` is a real second-level title — 19px, the step below the page title.
 * It marks a section that could stand alone: "Your rewards" under the store.
 *
 * `label` is the small tracked one that introduces a block rather than opening a
 * section: Details, Recognised for, Badges, Recent recognition. Using the big
 * one for those makes a profile read as six stacked pages.
 */
export function SectionHeading({
  children,
  action,
  rank = 'heading',
  className,
}: {
  children: ReactNode;
  action?: ReactNode;
  rank?: 'heading' | 'label';
  className?: string;
}) {
  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-3', className)}>
      <h2
        className={
          rank === 'label' ? 'label-section' : 'text-2xl font-bold tracking-[-0.02em] text-ink'
        }
      >
        {children}
      </h2>
      {action}
    </div>
  );
}
