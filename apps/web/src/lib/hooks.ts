import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useReducedMotion as useMotionReducedMotion } from 'motion/react';

/**
 * `prefers-reduced-motion`, as a first-class branch rather than a CSS
 * afterthought. Components read this and render a DIFFERENT, informative thing
 * — a split stack, a marker, a final value — not the same thing minus movement.
 */
export function usePrefersReducedMotion(): boolean {
  return useMotionReducedMotion() ?? false;
}

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(query).matches,
  );

  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = (): void => setMatches(mql.matches);
    onChange();
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);

  return matches;
}

/**
 * Used to pause the coin column's 8s specular sweep when it scrolls away —
 * DESIGN.md §3.1 asks for it explicitly, and a permanently animating element in
 * a sidebar is a real battery cost on a page people leave open all day.
 */
export function useOnScreen<T extends Element>(
  ref: React.RefObject<T | null>,
  rootMargin = '0px',
): boolean {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;

    const io = new IntersectionObserver(
      (entries) => setVisible(entries.some((e) => e.isIntersecting)),
      { rootMargin },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [ref, rootMargin]);

  return visible;
}

/**
 * Counts a number up over 600ms with an ease-out, per the `count.up` token.
 * Reduced motion returns the final value immediately — the number is the
 * information, the count is the decoration, so nothing is lost.
 */
export function useCountUp(value: number, durationMs: number, enabled: boolean): number {
  const [display, setDisplay] = useState(value);
  const fromRef = useRef(value);

  useEffect(() => {
    if (!enabled) {
      fromRef.current = value;
      setDisplay(value);
      return;
    }

    const from = fromRef.current;
    if (from === value) return;

    let raf = 0;
    const start = performance.now();
    const tick = (now: number): void => {
      const t = Math.min(1, (now - start) / durationMs);
      // ease-out cubic; matches the feel of --ease-kudora closely enough for a
      // scalar, and avoids importing a bezier solver for one number.
      const eased = 1 - (1 - t) ** 3;
      setDisplay(Math.round(from + (value - from) * eased));
      if (t < 1) raf = requestAnimationFrame(tick);
      else fromRef.current = value;
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, durationMs, enabled]);

  return display;
}

/** SSR-safe layout effect (the app is CSR-only today, but tests render in node). */
export const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

/** Escape-to-close, shared by Modal, the command palette and the drawer. */
export function useEscape(onEscape: () => void, active = true): void {
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onEscape();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onEscape, active]);
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Focus trap for the modal. Restores focus to whatever opened it, which is the
 * half people forget and the half keyboard users actually notice.
 */
export function useFocusTrap(active: boolean): React.RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!active) return;
    const container = ref.current;
    if (!container) return;

    const previous = document.activeElement as HTMLElement | null;
    const focusables = (): HTMLElement[] =>
      Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.offsetParent !== null || el === document.activeElement,
      );

    (focusables()[0] ?? container).focus({ preventScroll: true });

    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== 'Tab') return;
      const items = focusables();
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items.at(-1);
    if (first === undefined || last === undefined) return;
      const active2 = document.activeElement;

      if (e.shiftKey && (active2 === first || active2 === container)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active2 === last) {
        e.preventDefault();
        first.focus();
      }
    };

    container.addEventListener('keydown', onKeyDown);
    return () => {
      container.removeEventListener('keydown', onKeyDown);
      previous?.focus?.({ preventScroll: true });
    };
  }, [active]);

  return ref;
}

/** Locks background scroll while a sheet is open, without layout shift. */
export function useScrollLock(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const { body, documentElement } = document;
    const gutter = window.innerWidth - documentElement.clientWidth;
    const prevOverflow = body.style.overflow;
    const prevPadding = body.style.paddingInlineEnd;

    body.style.overflow = 'hidden';
    if (gutter > 0) body.style.paddingInlineEnd = `${gutter}px`;

    return () => {
      body.style.overflow = prevOverflow;
      body.style.paddingInlineEnd = prevPadding;
    };
  }, [active]);
}

/** Global ⌘K / Ctrl+K, plus the single-key `G` shortcut from DESIGN.md §4. */
export function useHotkey(
  match: (e: KeyboardEvent) => boolean,
  handler: () => void,
  active = true,
): void {
  /**
   * The latest-ref pattern, updated in an EFFECT rather than during render.
   *
   * Assigning `handlerRef.current = handler` in the render body is a write to
   * external state during render: under StrictMode's double invocation and
   * concurrent rendering, React may render a component whose output it then throws
   * away — and the discarded render would have already overwritten the ref that the
   * committed one depends on.
   */
  const handlerRef = useRef(handler);
  useEffect(() => {
    handlerRef.current = handler;
  }, [handler]);

  const isTypingTarget = useCallback((target: EventTarget | null): boolean => {
    const el = target as HTMLElement | null;
    if (!el) return false;
    return (
      el.isContentEditable ||
      el.tagName === 'INPUT' ||
      el.tagName === 'TEXTAREA' ||
      el.tagName === 'SELECT'
    );
  }, []);

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent): void => {
      if (!match(e)) return;
      // A bare letter shortcut must never steal a keystroke from a message box.
      if (!e.metaKey && !e.ctrlKey && isTypingTarget(e.target)) return;
      e.preventDefault();
      handlerRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [match, active, isTypingTarget]);
}

/**
 * A value that lags behind, so a search box is one request and not one per key.
 *
 * Returns the previous value until `delayMs` has passed with no further change.
 * The timer is cleared on every change and on unmount, so a component that goes
 * away mid-type does not set state on a corpse.
 */
export function useDebounced<T>(value: T, delayMs: number): T {
  const [settled, setSettled] = useState(value);

  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);

  return settled;
}
