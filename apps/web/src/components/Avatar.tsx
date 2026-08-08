import { useState } from 'react';

import { cn } from '@/lib/cn';
import { avatarHueIndex, initialsFor, initialsFontSize } from '@/lib/avatar';
import type { UserSummary } from '@/data/types';

export type AvatarSize = 20 | 24 | 32 | 40 | 56 | 80 | 120;

interface AvatarProps {
  user: Pick<UserSummary, 'id' | 'displayName' | 'avatarUrl' | 'samAccountName'>;
  size?: AvatarSize;
  /** Ring in the giving accent — used for the sender in a feed card. */
  ring?: 'none' | 'surface' | 'giving' | 'earned';
  className?: string;
  /**
   * Set when a sibling element already names the person (the feed card's
   * "Sara → Nima" line), so the avatar is not announced twice.
   */
  decorative?: boolean;
  title?: string;
}

/**
 * Initials avatar.
 *
 * This is the NORMAL rendering, not a fallback: 11% of the live directory has a
 * photo, so ~9 in 10 people in this product are a circle with two letters in
 * it, forever. That fact drove three decisions:
 *
 *  - the colour is derived from the user id with FNV-1a, so it is identical on
 *    every device and every session and becomes a real recognition cue;
 *  - the hue set deliberately excludes marigold and jade, because those two are
 *    load-bearing wallet semantics and a marigold avatar would read as money;
 *  - initials come from grapheme segmentation with Persian honorifics dropped
 *    and ZWNJ treated as part of a word — "علی‌رضا احمدی" is a two-word name
 *    that yields "عا", not a three-word name that yields "عر".
 *
 * `avatarUrl` may 404 (the directory's photo attribute goes stale), so a failed
 * image silently becomes the initials rather than a broken-image glyph.
 */
export function Avatar({
  user,
  size = 32,
  ring = 'none',
  className,
  decorative = false,
  title,
}: AvatarProps) {
  const [failed, setFailed] = useState(false);

  const { text, full } = initialsFor(user.displayName, user.samAccountName);
  const hue = avatarHueIndex(user.id);
  const glyphCount = Array.from(text).length;
  const label = title ?? full ?? user.displayName;

  const ringClass =
    ring === 'giving'
      ? 'ring-2 ring-marigold ring-offset-1 ring-offset-surface'
      : ring === 'earned'
        ? 'ring-2 ring-jade ring-offset-1 ring-offset-surface'
        : ring === 'surface'
          ? 'ring-2 ring-surface'
          : '';

  const shell = cn(
    'relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-coin',
    'select-none align-middle',
    ringClass,
    className,
  );

  const dimensions = { width: size, height: size } as const;

  if (user.avatarUrl && !failed) {
    return (
      <img
        src={user.avatarUrl}
        alt={decorative ? '' : label}
        aria-hidden={decorative || undefined}
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
        className={cn(shell, 'object-cover')}
        style={dimensions}
      />
    );
  }

  return (
    <span
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : label}
      aria-hidden={decorative || undefined}
      title={title}
      className={shell}
      style={{
        ...dimensions,
        // The hue token is a `color-mix` of shared palette colours, resolved by
        // the theme layer — never a literal in this file.
        backgroundColor: `var(--k-avatar-hue-${hue})`,
      }}
    >
      <span
        className="font-medium text-paper"
        style={{
          fontSize: initialsFontSize(size, glyphCount),
          // Persian initials are wider than Latin ones; a hair of negative
          // tracking keeps two graphemes inside a 24px circle.
          letterSpacing: glyphCount > 1 ? '-0.02em' : '0',
          lineHeight: 1,
        }}
      >
        {text}
      </span>
    </span>
  );
}

interface AvatarPairProps {
  sender: AvatarProps['user'];
  receiver: AvatarProps['user'];
  size?: AvatarSize;
  /** Accessible sentence, e.g. "Sara thanked Nima". */
  label: string;
}

/**
 * The visual atom of the whole product (DESIGN.md §4): sender and receiver
 * overlapping by 8px with a marigold connector between them.
 *
 * The overlap is a NEGATIVE LOGICAL MARGIN (`margin-inline-start: -8px`), so in
 * Persian the receiver sits to the LEFT of the sender and the connector's arrow
 * points left — the relationship follows reading order rather than being
 * mirrored by a stylesheet. The connector is drawn with `scale-x` flipped by
 * the same logical rule, which is why there is no `[dir=rtl]` block anywhere.
 */
export function AvatarPair({ sender, receiver, size = 32, label }: AvatarPairProps) {
  return (
    <span className="inline-flex items-center" role="img" aria-label={label}>
      <Avatar user={sender} size={size} decorative ring="surface" />

      <span
        aria-hidden="true"
        className="relative z-10 -mx-1 flex items-center text-marigold rtl:rotate-180"
        style={{ width: 14 }}
      >
        <svg viewBox="0 0 14 8" width="14" height="8" fill="none" aria-hidden="true">
          <path
            d="M0 4h9"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            opacity="0.55"
          />
          <path
            d="M8 1.2 11.4 4 8 6.8"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>

      <span className="-ms-2">
        <Avatar user={receiver} size={size} decorative ring="surface" />
      </span>
    </span>
  );
}
