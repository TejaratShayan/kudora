import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';

import { cn } from '@/lib/cn';
import { MARIGOLD_FILL_INTERACTIVE } from '@/theme/fills';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'earned';
export type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Renders a skeleton-free inline busy state; the label stays put. */
  busy?: boolean;
  iconStart?: ReactNode;
  iconEnd?: ReactNode;
  block?: boolean;
}

/**
 * Each variant is a COMPLETE class string rather than a base plus overrides.
 * That is what makes `primary` unable to lose its `text-on-marigold`: there is
 * no layering step where a caller could win.
 */
const VARIANTS: Record<ButtonVariant, string> = {
  // Marigold is the giving/primary action. Text is ink, always. See theme/fills.ts.
  primary: MARIGOLD_FILL_INTERACTIVE,
  secondary:
    'bg-surface text-text border border-border hover:border-border-strong hover:shadow-lift',
  ghost: 'bg-transparent text-text-muted hover:bg-sunken hover:text-text',
  // Jade = earned wallet. Only ever used for affordability/spend actions.
  earned: 'bg-jade text-ink hover:bg-jade/90',
};

const SIZES: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-sm gap-1.5 rounded-chip',
  md: 'h-10 px-4 text-sm gap-2 rounded-chip',
  lg: 'h-12 px-6 text-base gap-2 rounded-chip',
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'secondary',
    size = 'md',
    busy = false,
    iconStart,
    iconEnd,
    block = false,
    className,
    children,
    disabled,
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      // aria-busy rather than swapping the label for a spinner: the label is
      // what a screen-reader user is waiting on, and DESIGN.md has no spinners.
      aria-busy={busy || undefined}
      disabled={disabled || busy}
      className={cn(
        'inline-flex items-center justify-center font-medium whitespace-nowrap select-none',
        'transition-[background-color,border-color,box-shadow,opacity] duration-kudora ease-kudora',
        'disabled:cursor-not-allowed disabled:opacity-45',
        block && 'w-full',
        SIZES[size],
        VARIANTS[variant],
        busy && 'cursor-progress',
        className,
      )}
      {...rest}
    >
      {iconStart}
      <span className={cn(busy && 'opacity-70')}>{children}</span>
      {iconEnd}
    </button>
  );
});
