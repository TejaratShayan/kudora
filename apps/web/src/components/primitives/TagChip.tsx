import { cn } from '@/lib/cn';
import { useLocale } from '@/stores/ui';
import { formatNumber, numericFontClass } from '@/lib/format';
import { tagTint } from '@/lib/tag-tint';
import type { TagDto } from '@/data/types';

interface TagChipProps {
  tag: TagDto;
  selected?: boolean;
  onToggle?: (tag: TagDto) => void;
  /** Show the multiplier when it is not ×1 — it changes what the send is worth. */
  showMultiplier?: boolean;
  /**
   * Out of reach because the picker is full. NOT the same as absent: the chip
   * stays where it was, so the row does not reflow under the pointer and the
   * person can see what they would have to drop to take it.
   */
  disabled?: boolean;
  className?: string;
}

/**
 * A tag pill, in the tag's own colours.
 *
 * The colour belongs to the TAG, not to this component, so the same pair paints
 * the pill on the wall, the uppercase label on a board card and the chip in the
 * give flow. It comes from the slug via the theme layer — see `tag-tint.ts` for
 * why not from `TagDto.color`.
 *
 * A chip with no `onToggle` is a LABEL: it renders as a `<span>`, gets no press
 * response, and cannot be tabbed to. Most tags in this app are labels.
 */
export function TagChip({
  tag,
  selected = false,
  onToggle,
  showMultiplier = false,
  disabled = false,
  className,
}: TagChipProps) {
  const locale = useLocale();
  const label = tag.label[locale] || tag.label.en;
  const boosted = tag.multiplierBps !== 10000;
  const tint = tagTint(tag.slug);

  const classes = cn(
    'inline-flex items-center gap-1.5 rounded-pill px-3 py-1 text-xs font-semibold',
    onToggle && 'pressable cursor-pointer border',
    onToggle && (selected ? 'border-transparent' : 'border-line-input'),
    // Dimmed and not clickable, but still legible: somebody at the cap needs to
    // read what they are choosing between.
    disabled && 'cursor-not-allowed opacity-40',
    className,
  );

  /**
   * An unselected interactive chip is white with a hairline; selected, it takes
   * the tag's own tint. The distinction is FILL versus OUTLINE rather than one
   * tint versus another, so it survives greyscale and does not depend on a
   * viewer telling five soft pastels apart.
   */
  const style =
    onToggle && !selected ? { background: 'var(--color-surface)', color: 'var(--color-muted)' } : tint;

  const content = (
    <>
      <span>{label}</span>
      {showMultiplier && boosted && (
        /*
         * `formatNumber`, not `toFixed`. A multiplier rendered with `toFixed`
         * comes out "1.25" in Latin digits under `fa` — the one number on this
         * chip, in the wrong script, sitting beside a Persian label. Intl also
         * gives the Persian decimal separator, which `toFixed` cannot.
         */
        <span className={cn('opacity-70', numericFontClass(locale))}>
          ×{formatNumber(tag.multiplierBps / 10000, locale)}
        </span>
      )}
    </>
  );

  if (!onToggle) {
    return (
      <span className={classes} style={style}>
        {content}
      </span>
    );
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={selected}
      disabled={disabled}
      onClick={() => onToggle(tag)}
      className={classes}
      style={style}
    >
      {content}
    </button>
  );
}
