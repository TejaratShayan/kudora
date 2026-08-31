import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { create } from 'zustand';

import { cn } from '@/lib/cn';
import { usePrefersReducedMotion } from '@/lib/hooks';

export type ToastTone = 'neutral' | 'accent' | 'warn' | 'danger';

export interface Toast {
  id: string;
  message: string;
  tone: ToastTone;
  /** Optional undo/see-it affordance. Kept to one action by design. */
  action?: { label: string; onPress: () => void };
  durationMs: number;
}

interface ToastState {
  toasts: Toast[];
  push: (toast: Omit<Toast, 'id' | 'durationMs' | 'tone'> & Partial<Toast>) => string;
  dismiss: (id: string) => void;
}

export const useToastStore = create<ToastState>((set) => ({
  toasts: [],
  push: (input) => {
    const id = crypto.randomUUID();
    const toast: Toast = {
      id,
      message: input.message,
      tone: input.tone ?? 'neutral',
      durationMs: input.durationMs ?? 4200,
      ...(input.action ? { action: input.action } : {}),
    };
    set((s) => ({ toasts: [...s.toasts, toast] }));
    return id;
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

/** Imperative helper, so non-React code (the data layer) can raise one too. */
export const toast = (
  message: string,
  options?: Partial<Pick<Toast, 'tone' | 'durationMs' | 'action'>>,
): string => useToastStore.getState().push({ message, ...options });

const TONE_BAR: Record<ToastTone, string> = {
  neutral: 'bg-muted-3',
  accent: 'bg-accent',
  warn: 'bg-warn',
  danger: 'bg-danger',
};

function ToastRow({ item }: { item: Toast }) {
  const dismiss = useToastStore((s) => s.dismiss);
  const reduced = usePrefersReducedMotion();

  useEffect(() => {
    const timer = setTimeout(() => dismiss(item.id), item.durationMs);
    return () => clearTimeout(timer);
  }, [item.id, item.durationMs, dismiss]);

  return (
    <motion.div
      layout
      // Enters from ABOVE, following the viewport it is now anchored to: a
      // toast that slides up while sitting at the top reads as though it is
      // leaving. Not direction-aware either way — it is not part of the reading
      // flow, so it does not mirror.
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: -12, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={reduced ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.98 }}
      transition={{ duration: reduced ? 0 : 0.24, ease: [0.16, 1, 0.3, 1] }}
      /**
       * Ink on paper-white text, and the inverse of everything else on screen.
       * A toast has to be findable the instant it appears without stealing focus
       * — it never does — and inverting is the one move that reads as "this is
       * not part of the page" without needing a shadow or an animation to say so.
       */
      className="pointer-events-auto flex w-[min(92vw,26rem)] items-center gap-3 overflow-hidden rounded-control bg-ink py-3 ps-0 pe-3 shadow-toast"
    >
      <span
        className={cn('h-8 w-1 shrink-0 rounded-e-pill', TONE_BAR[item.tone])}
        aria-hidden="true"
      />
      <p className="min-w-0 flex-1 text-md font-medium text-bg">{item.message}</p>
      {item.action && (
        <button
          type="button"
          onClick={() => {
            item.action?.onPress();
            dismiss(item.id);
          }}
          className="shrink-0 rounded-lg px-2 py-1 text-md font-semibold text-bg underline underline-offset-2 hover:bg-white/10"
        >
          {item.action.label}
        </button>
      )}
    </motion.div>
  );
}

/**
 * Toast viewport.
 *
 * `aria-live="polite"` on a container that always exists, rather than one that
 * appears with the first toast — a live region inserted at the same moment as
 * its content is not announced by most screen readers.
 *
 * This is also the reduced-motion FALLBACK CHANNEL for the coin flight: when
 * motion is reduced the coins do not fly, the balance updates instantly and a
 * toast says where they went (DESIGN.md §5). So the toast is load-bearing, not
 * garnish.
 */
export function ToastViewport() {
  const toasts = useToastStore((s) => s.toasts);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="status"
      aria-live="polite"
      aria-atomic="false"
      // TOP, asked for directly. It was bottom-anchored, which on a phone put it
      // over the tab bar and on desktop below the thing the person had just
      // pressed — a message about a failed action arriving furthest from where
      // the action was.
      className="pointer-events-none fixed inset-x-0 top-0 z-60 flex flex-col items-center gap-2 p-4"
    >
      <AnimatePresence initial={false}>
        {toasts.map((item) => (
          <ToastRow key={item.id} item={item} />
        ))}
      </AnimatePresence>
    </div>,
    document.body,
  );
}
