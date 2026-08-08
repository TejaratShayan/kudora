import { forwardRef, type HTMLAttributes } from 'react';

import { cn } from '@/lib/cn';

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  as?: 'div' | 'article' | 'section' | 'li';
  /** Sunken uses paper-2 / a darker plum — the admin skin and inset panels. */
  tone?: 'raised' | 'sunken' | 'flat';
  interactive?: boolean;
}

/**
 * The elevation model, in one place.
 *
 * Light mode: a warm plum-tinted shadow. Dark mode: NO shadow at all, and a 1px
 * rgba(255,255,255,.06) inner top border instead. Both are baked into the
 * `elevated` utility, so a card never branches on the scheme and a new surface
 * cannot accidentally ship a black shadow in dark mode.
 */
export const Card = forwardRef<HTMLDivElement, CardProps>(function Card(
  { as = 'div', tone = 'raised', interactive = false, className, children, ...rest },
  ref,
) {
  // The element varies (`li` inside a grid, `article` in a feed), but the ref
  // is always an HTMLElement; narrowing the tag keeps the union out of JSX's
  // ref inference, which cannot resolve a four-way intersection.
  const Tag = as as 'div';

  return (
    <Tag
      ref={ref}
      className={cn(
        'rounded-card border',
        tone === 'raised' && 'bg-surface border-border elevated',
        tone === 'sunken' && 'bg-sunken border-transparent',
        tone === 'flat' && 'bg-surface border-border',
        interactive &&
          'transition-shadow duration-kudora ease-kudora hover:shadow-lift focus-within:shadow-lift',
        className,
      )}
      {...rest}
    >
      {children}
    </Tag>
  );
});
