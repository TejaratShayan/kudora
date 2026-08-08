import { memo } from 'react';
import { Link } from 'react-router';
import { motion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { REACTION_EMOJI, motion as motionTokens } from '@kudora/shared';

import { cn } from '@/lib/cn';
import { AvatarPair } from '@/components/Avatar';
import { Amount } from '@/components/primitives/Amount';
import { TagChip } from '@/components/primitives/TagChip';
import { formatDateTime, formatRelativeTime } from '@/lib/format';
import { usePrefersReducedMotion } from '@/lib/hooks';
import { useLocale } from '@/stores/ui';
import type { RecognitionDto } from '@/data/types';

interface FeedCardProps {
  recognition: RecognitionDto;
  /** Position in the list, for the 40ms stagger (capped at 8 items). */
  index?: number;
  /** Just arrived — drives the entrance, and its reduced-motion substitute. */
  isNew?: boolean;
  onReact?: (recognitionId: string, emoji: string) => void;
  /** The composer renders this same component as its live preview. */
  preview?: boolean;
}

/**
 * The feed card — "the visual atom of the whole product" (DESIGN.md §4).
 *
 * Everything about its hierarchy is one decision applied consistently: THE
 * MESSAGE IS THE PRODUCT.
 *
 *  - The message is `base/26`, capped at 68ch, with four lines of vertical space
 *    reserved whether or not it needs them, and it is NEVER truncated. A
 *    thank-you that ends in an ellipsis is not a thank-you.
 *  - The amount sits top-right at `sm`, tabular, in the faint text colour. It is
 *    deliberately unemphatic: where the message and the number compete for
 *    space or attention, the number loses.
 *  - Sender and receiver overlap by 8px with a marigold connector, which is the
 *    one piece of chrome that is allowed to be bright.
 *
 * Motion: `spring.card` entrance with a 40ms stagger. Under reduced motion a
 * new card does not slide — it gets a 1s marigold leading edge instead, so
 * "this one is new" survives without movement.
 */
export const FeedCard = memo(function FeedCard({
  recognition: r,
  index = 0,
  isNew = false,
  onReact,
  preview = false,
}: FeedCardProps) {
  const { t } = useTranslation();
  const locale = useLocale();
  const reduced = usePrefersReducedMotion();

  const staggerSeconds =
    Math.min(index, motionTokens.staggerListCap) * (motionTokens.staggerListMs / 1000);

  const relationLabel = t('feed.gaveTo', {
    sender: r.sender.displayName,
    receiver: r.receiver.displayName,
  });

  const reactionRow = onReact ? REACTION_EMOJI : [];

  return (
    <motion.article
      layout={!reduced}
      initial={reduced ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reduced ? { opacity: 0 } : { opacity: 0, y: -6 }}
      transition={{
        type: 'spring',
        stiffness: motionTokens.springCard.stiffness,
        damping: motionTokens.springCard.damping,
        delay: reduced ? 0 : staggerSeconds,
      }}
      className={cn(
        'bg-surface border-border elevated rounded-card border border-s-2 border-s-transparent p-5',
        !preview && 'transition-shadow duration-kudora ease-kudora hover:shadow-lift',
        // The reduced-motion substitute for the slide-in entrance.
        reduced && isNew && 'insert-marker',
      )}
    >
      <header className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <span aria-hidden="true">
            <AvatarPair sender={r.sender} receiver={r.receiver} size={32} label={relationLabel} />
          </span>

          <div className="min-w-0">
            <p className="truncate text-sm text-text">
              <Link
                to={`/people/${r.sender.id}`}
                className="font-medium hover:text-giving"
                onClick={(e) => preview && e.preventDefault()}
              >
                {r.sender.displayName}
              </Link>
              <span className="mx-1.5 text-text-faint" aria-hidden="true">
                →
              </span>
              <Link
                to={`/people/${r.receiver.id}`}
                className="font-medium hover:text-giving"
                onClick={(e) => preview && e.preventDefault()}
              >
                {r.receiver.displayName}
              </Link>
            </p>

            <p className="mt-0.5 flex items-center gap-1.5 text-xs text-text-faint">
              <time dateTime={r.createdAt} title={formatDateTime(r.createdAt, locale)}>
                {formatRelativeTime(r.createdAt, locale)}
              </time>
              {r.editedAt && <span>· {t('feed.edited')}</span>}
              {r.visibility === 'PRIVATE' && <span>· {t('feed.private')}</span>}
            </p>
          </div>
        </div>

        {/* Quiet on purpose. The number never competes with the message. */}
        <div className="flex shrink-0 flex-col items-end">
          <Amount value={r.amount + r.bonusAmount} tone="quiet" className="text-sm" />
          {r.bonusAmount > 0 && (
            <span className="text-xs text-earned tabular" title={`×${(r.multiplierBps / 10000).toFixed(2)}`}>
              ×{(r.multiplierBps / 10000).toFixed(2)}
            </span>
          )}
        </div>
      </header>

      {/* base/26, 68ch, four lines reserved, never clamped. */}
      <p className="message-body mt-4 text-text">{r.message}</p>

      {r.tags.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-1.5">
          {r.tags.map((tag) => (
            <TagChip key={tag.id} tag={tag} />
          ))}
        </div>
      )}

      <footer className="mt-4 flex flex-wrap items-center gap-2">
        {r.reactions.map((reaction) => (
          <button
            key={reaction.emoji}
            type="button"
            disabled={!onReact}
            onClick={() => onReact?.(r.id, reaction.emoji)}
            aria-pressed={reaction.mine}
            className={cn(
              'inline-flex h-7 items-center gap-1 rounded-chip border px-2 text-xs',
              'transition-colors duration-kudora ease-kudora',
              reaction.mine
                ? 'border-people bg-people/12 text-people'
                : 'border-border text-text-muted hover:border-border-strong',
            )}
          >
            <span aria-hidden="true">{reaction.emoji}</span>
            <span className="tabular">{reaction.count}</span>
          </button>
        ))}

        {/* The remaining canonical emoji, offered once the row is not crowded. */}
        {reactionRow
          .filter((emoji) => !r.reactions.some((x) => x.emoji === emoji))
          .slice(0, r.reactions.length > 1 ? 1 : 2)
          .map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => onReact?.(r.id, emoji)}
              aria-label={t('feed.addReaction')}
              className="inline-flex h-7 items-center rounded-chip border border-dashed border-border px-2 text-xs opacity-60 transition-opacity hover:opacity-100"
            >
              <span aria-hidden="true">{emoji}</span>
            </button>
          ))}

        {r.commentCount > 0 && (
          <span className="ms-auto text-xs text-text-faint">
            {t('feed.comments', { count: r.commentCount })}
          </span>
        )}
      </footer>
    </motion.article>
  );
});
