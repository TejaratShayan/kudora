import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';

import { cn } from '@/lib/cn';
import { useEscape, usePrefersReducedMotion } from '@/lib/hooks';

interface PopoverProps {
  /** The trigger. Receives the props it must spread for ARIA to be correct. */
  trigger: (props: {
    'aria-expanded': boolean;
    'aria-haspopup': 'dialog';
    'aria-controls': string;
    onClick: () => void;
    ref: React.RefObject<HTMLButtonElement | null>;
  }) => ReactNode;
  children: ReactNode;
  /** Accessible name for the panel itself. */
  label: string;
  align?: 'start' | 'end';
  className?: string;
}

/**
 * A small anchored panel: the header wallet, the notification bell, the theme
 * and locale menus.
 *
 * Anchoring uses `inset-inline-start/end` rather than left/right, so an
 * end-aligned panel hangs off the correct edge in Persian without a mirrored
 * rule. Escape closes it, an outside pointer-down closes it, and focus returns
 * to the trigger — the same contract as Modal, at a smaller size.
 */
export function Popover({ trigger, children, label, align = 'end', className }: PopoverProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const reduced = usePrefersReducedMotion();

  useEscape(() => {
    if (!open) return;
    setOpen(false);
    triggerRef.current?.focus();
  }, open);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent): void => {
      const target = e.target as Node;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  return (
    <div className="relative">
      {trigger({
        'aria-expanded': open,
        'aria-haspopup': 'dialog',
        'aria-controls': id,
        onClick: () => setOpen((v) => !v),
        ref: triggerRef,
      })}

      <AnimatePresence>
        {open && (
          <motion.div
            id={id}
            ref={panelRef}
            role="dialog"
            aria-label={label}
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: -4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: reduced ? 0 : 0.18, ease: [0.16, 1, 0.3, 1] }}
            className={cn(
              // Glass, like every other surface that floats (§8). A popover is
              // the smallest one, so it is also the one where the tint floor
              // matters most: the panel is only ~200px wide and whatever it
              // lands on is entirely out of its control.
              'glass absolute top-[calc(100%+8px)] z-40 rounded-card p-3',
              align === 'end' ? 'end-0' : 'start-0',
              className,
            )}
          >
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
