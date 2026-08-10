import { useId, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { useEscape, useFocusTrap, usePrefersReducedMotion, useScrollLock } from '@/lib/hooks';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** Rendered as the accessible description and, if `showDescription`, visibly. */
  description?: string;
  showDescription?: boolean;
  size?: 'sm' | 'md' | 'lg' | 'wide';
  children: ReactNode;
  /** Right-aligned action row pinned to the bottom of the sheet. */
  footer?: ReactNode;
}

const SIZES = {
  sm: 'max-w-md',
  md: 'max-w-xl',
  lg: 'max-w-3xl',
  // The composer is two panes side by side above 900px.
  wide: 'max-w-5xl',
} as const;

/**
 * Modal.
 *
 * Accessibility contract, all of it deliberate:
 *   - `role="dialog"` + `aria-modal` + labelled by the title + described by the
 *     description, so a screen reader announces what this is before the content;
 *   - focus moves into the sheet on open and RETURNS to the trigger on close —
 *     the half people skip and the half keyboard users notice;
 *   - Tab cycles inside the sheet; Escape closes; the scrim is clickable but
 *     `onMouseDown` on the scrim only, so a drag that ends outside a text field
 *     does not dismiss the composer you were typing in;
 *   - background scroll is locked without a layout jump.
 *
 * Motion: 240ms `ease.out` (the `ease.out` token), scrim fades, sheet rises 8px.
 * Under reduced motion the sheet appears in place — a dialog's position is not
 * information the movement was carrying, so there is nothing to substitute.
 *
 * §8 material: the sheet is GLASS, and the scrim blurs too. Both, and in that
 * order, for a reason — a scrim that only dims leaves the page behind it fully
 * legible, so the sheet reads as a rectangle sitting on top of a still-busy
 * screen. Blurring the scrim pushes the page out of focus and turns it into the
 * ground; the sheet's own blur then picks up that softened colour and bleeds it
 * through the panel, which is what makes the material read as glass rather than
 * as a grey box with rounded corners.
 *
 * The scrim's blur is deliberately the smaller of the two. Stack two heavy
 * blurs and the sheet has nothing left with any structure to refract, and the
 * whole effect flattens back out into the box it was trying not to be.
 */
export function Modal({
  open,
  onClose,
  title,
  description,
  showDescription = false,
  size = 'md',
  children,
  footer,
}: ModalProps) {
  const { t } = useTranslation();
  const closeLabel = t('common.close');
  const titleId = useId();
  const descId = useId();
  const reduced = usePrefersReducedMotion();
  const trapRef = useFocusTrap(open);

  useEscape(onClose, open);
  useScrollLock(open);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
          <motion.div
            className="bg-scrim absolute inset-0 backdrop-blur-[6px]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduced ? 0 : 0.24, ease: [0.16, 1, 0.3, 1] }}
            onMouseDown={onClose}
          />

          <motion.div
            ref={trapRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={description ? descId : undefined}
            tabIndex={-1}
            className={cn(
              // `glass` brings its own border and its own two-tone edge; a
              // `border-line` here would paint over the bright top hairline
              // that is doing the work of making the panel look lit.
              'glass relative flex max-h-[92dvh] w-full flex-col',
              'rounded-t-sheet sm:rounded-sheet',
              SIZES[size],
            )}
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.985 }}
            animate={reduced ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.985 }}
            transition={{ duration: reduced ? 0 : 0.24, ease: [0.16, 1, 0.3, 1] }}
          >
            <header className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
              <div className="min-w-0">
                <h2 id={titleId} className="text-lg font-semibold text-ink">
                  {title}
                </h2>
                {description && (
                  <p
                    id={descId}
                    className={cn('mt-1 text-sm text-muted', !showDescription && 'sr-only')}
                  >
                    {description}
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label={closeLabel}
                className="rounded-pill p-1.5 text-muted transition-colors hover:bg-surface-alt hover:text-ink"
              >
                <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                  <path
                    d="M4 4l8 8M12 4l-8 8"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            </header>

            <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>

            {footer && (
              <footer className="flex items-center justify-end gap-2 border-t border-line px-5 py-4">
                {footer}
              </footer>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
