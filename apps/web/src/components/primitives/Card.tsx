import { forwardRef, type HTMLAttributes } from 'react';

import { cn } from '@/lib/cn';

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  as?: 'div' | 'article' | 'section' | 'li';
  tone?: CardTone;
  interactive?: boolean;
}

/**
 * The surfaces a card can be.
 *
 * This is a paper design, so there is no elevation LADDER — a card is either on
 * the page or it is a tinted panel saying something about itself. Depth comes
 * from the hairline and from spacing.
 *
 *   plain   white on a hairline, `shadow-card`. Almost everything.
 *   wall    the feed card: larger radius, and it lifts under a pointer.
 *   accent  a positive/instant state. Tinted fill, tinted border.
 *   warn    expiry, money, a withheld result. Never decorative.
 *   danger  a decline, and only a decline.
 */
export type CardTone = 'plain' | 'wall' | 'accent' | 'warn' | 'danger';

const TONES: Record<CardTone, string> = {
  plain: 'card',
  wall: 'wall-card',
  accent: 'bg-accent-soft border border-accent-line rounded-card',
  warn: 'bg-warn-soft border border-warn-line rounded-card',
  danger: 'bg-danger-soft border border-danger/30 rounded-card',
};

export const Card = forwardRef<HTMLDivElement, CardProps>(function Card(
  { as = 'div', tone = 'plain', interactive = false, className, children, ...rest },
  ref,
) {
  // The element varies (`li` inside a grid, `article` in a feed), but the ref
  // is always an HTMLElement; narrowing the tag keeps the union out of JSX's
  // ref inference, which cannot resolve a four-way intersection.
  const Tag = as as 'div';

  return (
    <Tag
      ref={ref}
      className={cn(TONES[tone], interactive && 'cursor-pointer', className)}
      {...rest}
    >
      {children}
    </Tag>
  );
});
