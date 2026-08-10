import { cn } from '@/lib/cn';

/**
 * Skeletons, never spinners (DESIGN.md §5) — and skeletons that MATCH the final
 * layout, which is the part that actually matters. A generic grey box that gets
 * replaced by a differently-shaped card is a layout shift with extra steps.
 *
 * The sheen animation is decorative and is switched off under reduced motion by
 * `global.css`; the skeleton itself remains, because the shape is the
 * information.
 */

interface SkeletonProps {
  className?: string;
  /** Multiplies the base line height for text placeholders. */
  lines?: number;
}

export function Skeleton({ className }: SkeletonProps) {
  return <div aria-hidden="true" className={cn('skeleton', className)} />;
}

export function SkeletonText({ lines = 3, className }: SkeletonProps) {
  return (
    <div aria-hidden="true" className={cn('flex flex-col gap-2', className)}>
      {Array.from({ length: lines }, (_, i) => (
        <div
          key={i}
          className="skeleton h-4 rounded-pill"
          // Ragged right edge: a perfect rectangle does not read as text.
          style={{ width: i === lines - 1 ? '62%' : `${92 - i * 6}%` }}
        />
      ))}
    </div>
  );
}

export function SkeletonCircle({ size }: { size: number }) {
  return (
    <div
      aria-hidden="true"
      className="skeleton shrink-0 rounded-full"
      style={{ width: size, height: size }}
    />
  );
}

/**
 * The feed's loading state. It is the FeedCard's geometry exactly: two 32px
 * avatars, a four-line message block, a chip row and an amount — so the swap to
 * real content moves nothing.
 */
export function FeedCardSkeleton() {
  return (
    // Matches FeedCard's material exactly. A skeleton that resolves into a
    // different surface than the one it stood in for is a layout shift with
    // extra steps — DESIGN.md §5 asks for skeletons that match the final layout.
    <div className="bg-surface border-line shadow-card rounded-card border p-4">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center">
          <SkeletonCircle size={32} />
          <div className="-ms-2">
            <SkeletonCircle size={32} />
          </div>
          <Skeleton className="ms-3 h-4 w-40 rounded-pill" />
        </div>
        <Skeleton className="h-4 w-14 rounded-pill" />
      </div>

      <div className="mt-4" style={{ minBlockSize: 'calc(26px * 4)' }}>
        <SkeletonText lines={4} />
      </div>

      <div className="mt-4 flex gap-2">
        <Skeleton className="h-6 w-24 rounded-pill" />
        <Skeleton className="h-6 w-28 rounded-pill" />
      </div>
    </div>
  );
}

export function FeedSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className="flex flex-col gap-4" role="status" aria-live="polite" aria-busy="true">
      {Array.from({ length: count }, (_, i) => (
        <FeedCardSkeleton key={i} />
      ))}
    </div>
  );
}
