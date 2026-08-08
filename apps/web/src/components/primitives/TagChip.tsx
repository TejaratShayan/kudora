import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/cn';
import { useLocale } from '@/stores/ui';
import type { TagDto } from '@/data/types';
import { MARIGOLD_FILL } from '@/theme/fills';

type Accent = 'marigold' | 'jade' | 'blush' | 'neutral';

/** Tag.color is an admin-editable string, so unknown values degrade, not crash. */
function accentOf(color: string): Accent {
  return color === 'marigold' || color === 'jade' || color === 'blush' ? color : 'neutral';
}

/**
 * Quiet by default. A feed card's tags sit UNDER the message and must never
 * out-shout it — accents are used as text colour at *-ink strength on light
 * surfaces, not as fills, unless the chip is actively selected.
 */
const QUIET: Record<Accent, string> = {
  marigold: 'text-giving border-giving/25 bg-giving/8',
  jade: 'text-earned border-earned/25 bg-earned/8',
  blush: 'text-people border-people/25 bg-people/8',
  neutral: 'text-text-muted border-border bg-sunken',
};

const SELECTED: Record<Accent, string> = {
  // The one marigold fill in this component, and it carries ink text by construction.
  marigold: `${MARIGOLD_FILL} border-marigold`,
  jade: 'bg-jade text-ink border-jade',
  blush: 'bg-blush text-ink border-blush',
  neutral: 'bg-plum-2 text-paper border-plum-2',
};

interface TagChipProps {
  tag: TagDto;
  selected?: boolean;
  onToggle?: (tag: TagDto) => void;
  size?: 'sm' | 'md';
  /** Show the multiplier when it is not ×1.00 — it changes what the send is worth. */
  showMultiplier?: boolean;
}

export function TagChip({
  tag,
  selected = false,
  onToggle,
  size = 'sm',
  showMultiplier = false,
}: TagChipProps) {
  const locale = useLocale();
  const { t } = useTranslation();
  const accent = accentOf(tag.color);
  const label = tag.label[locale] || tag.label.en;
  const boosted = tag.multiplierBps !== 10000;

  const classes = cn(
    'inline-flex items-center gap-1 rounded-chip border font-medium',
    'transition-colors duration-kudora ease-kudora',
    size === 'sm' ? 'h-6 px-2 text-xs' : 'h-8 px-3 text-sm',
    selected ? SELECTED[accent] : QUIET[accent],
    onToggle && 'cursor-pointer',
  );

  const content = (
    <>
      <span aria-hidden="true">{tag.icon}</span>
      <span>{label}</span>
      {showMultiplier && boosted && (
        <span className="opacity-80 tabular" aria-label={t('composer.tagsHint', { max: 3 })}>
          ×{(tag.multiplierBps / 10000).toFixed(2)}
        </span>
      )}
    </>
  );

  if (!onToggle) {
    return <span className={classes}>{content}</span>;
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={selected}
      onClick={() => onToggle(tag)}
      className={classes}
    >
      {content}
    </button>
  );
}
