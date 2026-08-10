import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';

import { cn } from '@/lib/cn';

export type ButtonVariant = 'primary' | 'secondary' | 'warn' | 'danger' | 'ghost';
export type ButtonSize = 'sm' | 'md' | 'lg' | 'touch';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Renders an inline busy state; the label stays put. */
  busy?: boolean;
  iconStart?: ReactNode;
  iconEnd?: ReactNode;
  block?: boolean;
}

/**
 * Each variant is a COMPLETE class string rather than a base plus overrides.
 * That is what stops `primary` losing its `text-on-accent`: there is no layering
 * step where a caller could win.
 *
 * `primary` fills with `accent-strong`, NOT with `accent`. White on the brand
 * green measures 3.99:1 and fails AA for a 14px label — see the note on
 * `onAccent` in the shared tokens. The brand green is for borders, tints and
 * large figures; this is the green that carries text.
 */
const VARIANTS: Record<ButtonVariant, string> = {
  /*
   * The resting shadow is part of the primary button in the mock, not a hover
   * state — it is what separates a filled green button from a green rectangle
   * on a white card. Same alpha as the card shadow, three times the opacity.
   */
  primary:
    'bg-accent-strong text-on-accent border-transparent shadow-[0_1px_2px_rgba(31,28,25,.12)] hover:bg-accent-hover',
  /** The quiet default: white, a real boundary, and the action named in accent. */
  secondary:
    'bg-surface text-accent-strong border-line-input hover:border-accent hover:bg-accent-soft',
  /** Expiry and money. Used by the wall's nudge and nowhere decorative. */
  warn: 'bg-warn text-on-accent border-transparent hover:brightness-95',
  /**
   * Decline. An outline that only commits to red on hover — a destructive
   * button that is red at rest reads as an error message in a table of rows
   * where most decisions are approvals.
   */
  danger: 'bg-surface text-ink border-line-input hover:border-danger hover:text-danger',
  ghost: 'bg-transparent text-muted border-transparent hover:bg-surface-alt hover:text-ink',
};

const SIZES: Record<ButtonSize, string> = {
  sm: 'min-h-8 px-3 py-1.5 text-sm font-semibold gap-1.5 rounded-lg',
  md: 'min-h-9 px-4 py-2.5 text-md font-semibold gap-2 rounded-control',
  lg: 'min-h-11 px-6 py-3 text-lg font-bold gap-2 rounded-control',
  /**
   * The café counter, where every control must be at least 44px tall. It is a
   * shared device operated one-handed with a queue waiting, which is the one
   * place in this app where a mis-tap costs somebody their coffee.
   */
  touch: 'min-h-11 px-6 py-4 text-lg font-bold gap-2 rounded-control',
};

const BASE =
  'inline-flex items-center justify-center border whitespace-nowrap select-none pressable';

/**
 * The same appearance, for a real `<a>`.
 *
 * "Give kudos" navigates, so it must BE a link: middle-click, open-in-new-tab
 * and the browser's own status bar all come free with an anchor and none of them
 * can be reimplemented on a button. Rendering an anchor that merely looks like a
 * button is the correct trade; rendering a button that navigates is not.
 */
export function linkButtonClass(
  variant: ButtonVariant = 'secondary',
  size: ButtonSize = 'md',
): string {
  return cn(BASE, SIZES[size], VARIANTS[variant]);
}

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
      // what a screen-reader user is waiting on.
      aria-busy={busy || undefined}
      disabled={disabled || busy}
      className={cn(
        BASE,
        // No `pointer-events-none`: it would suppress the `not-allowed` cursor
        // that is the whole point of the next class.
        'disabled:cursor-not-allowed',
        /**
         * A real disabled STATE, not the enabled one at 45% opacity. Opacity
         * fades the border and the label together and leaves a button that looks
         * like it is still loading; the design calls for a flat grey fill with
         * grey text, which reads as "not available" at a glance and at any zoom.
         */
        'disabled:bg-disabled disabled:text-muted-4 disabled:border-line disabled:hover:bg-disabled',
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
