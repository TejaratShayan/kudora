import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { EMOJI_GROUPS, THROW_PALETTE } from '@kudora/shared';

import { Popover } from './Popover';
import { cn } from '@/lib/cn';

/**
 * The emoji keyboard, in the two shapes the product needs.
 *
 * `mode="one"`  — a tag's icon. Picking replaces the value and closes.
 * `mode="many"` — the forbidden list. Picking toggles and the panel stays open,
 *                 because forbidding emoji is something people do in a batch.
 *
 * ── Why `highlight` exists ───────────────────────────────────────────────────
 *
 * The moderation screen forbids emoji from the THROW PALETTE — eight of them —
 * while this keyboard offers 264. Forbidding one of the other 256 is accepted,
 * stored, shown as a pill, and does nothing at all, because it was never on
 * offer to begin with. That dead end existed before this component (the old
 * text box accepted anything) and a full keyboard makes it far easier to reach.
 *
 * So the caller passes the set that actually has an effect and it is marked. Not
 * hidden and not disabled: the palette can grow, a rule written today should
 * still hold tomorrow, and refusing the click would be a worse lie than the ring
 * that says "this one is live".
 */
export function EmojiPicker({
  value,
  onPick,
  mode = 'one',
  highlight,
  label,
  triggerClassName,
}: {
  /** The current selection: one emoji, or the set that is on. */
  value: string | readonly string[];
  onPick: (emoji: string) => void;
  mode?: 'one' | 'many';
  /** Emoji that currently have an effect, marked in the grid. */
  highlight?: readonly string[];
  label: string;
  triggerClassName?: string;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');

  const selected = useMemo(
    () => new Set(typeof value === 'string' ? (value === '' ? [] : [value]) : value),
    [value],
  );
  const live = useMemo(() => new Set(highlight ?? []), [highlight]);

  /*
   * Search is over the GROUP name, not over emoji names — there is no emoji-name
   * table here and shipping one costs more than the whole dataset. Typing "food"
   * narrows to that section, which is what the groups are for; typing an emoji
   * itself also matches, so pasting one finds it.
   */
  const groups = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (term === '') return EMOJI_GROUPS;
    return EMOJI_GROUPS.map((group) => ({
      key: group.key,
      emoji: group.emoji.filter(
        (e) => e === query.trim() || t(`emoji.group.${group.key}`).toLowerCase().includes(term),
      ),
    })).filter((group) => group.emoji.length > 0);
  }, [query, t]);

  return (
    <Popover
      label={label}
      align="start"
      className="w-[320px] max-w-[92vw] p-2"
      trigger={(props) => (
        <button
          type="button"
          {...props}
          className={cn(
            'field pressable flex items-center justify-center text-xl',
            triggerClassName ?? 'h-11 w-16',
          )}
        >
          {typeof value === 'string' && value !== '' ? (
            <span aria-hidden="true">{value}</span>
          ) : (
            <span className="text-sm text-muted-2">{t('emoji.choose')}</span>
          )}
        </button>
      )}
    >
      <input
        type="text"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={t('emoji.search')}
        aria-label={t('emoji.search')}
        className="field mb-2 w-full px-2.5 py-2 text-sm"
      />

      <div className="max-h-[280px] overflow-y-auto">
        {groups.map((group) => (
          <section key={group.key} className="mb-2">
            <p className="label-caps mb-1 px-1">{t(`emoji.group.${group.key}`)}</p>
            <div className="grid grid-cols-8 gap-0.5">
              {group.emoji.map((emoji) => {
                const on = selected.has(emoji);
                return (
                  <button
                    key={emoji}
                    type="button"
                    aria-pressed={mode === 'many' ? on : undefined}
                    // The character is the label. A screen reader announces the
                    // emoji's own name, which is better than anything we could
                    // write here and is already localised by the platform.
                    aria-label={emoji}
                    onClick={() => onPick(emoji)}
                    className={cn(
                      'pressable grid aspect-square place-items-center rounded-control text-xl',
                      on ? 'bg-accent-soft ring-1 ring-accent' : 'hover:bg-surface-head',
                      // Ring, not a colour swap: it has to survive being selected.
                      !on && live.has(emoji) && 'ring-1 ring-line-strong',
                    )}
                  >
                    <span aria-hidden="true">{emoji}</span>
                  </button>
                );
              })}
            </div>
          </section>
        ))}

        {groups.length === 0 && (
          <p className="px-1 py-4 text-center text-sm text-muted-2">{t('emoji.noMatch')}</p>
        )}
      </div>
    </Popover>
  );
}

/** Re-exported so a caller marking the live set does not import from two places. */
export { THROW_PALETTE };
