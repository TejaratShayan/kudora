import { useState } from 'react';

import { cn } from '@/lib/cn';
import { avatarHueIndex, avatarSrc, initialsFor, initialsFontSize } from '@/lib/avatar';
import type { UserSummary } from '@/data/types';

export type AvatarSize = 22 | 26 | 28 | 34 | 38 | 44 | 72;

interface AvatarProps {
  user: Pick<UserSummary, 'id' | 'displayName' | 'avatarUrl' | 'samAccountName'>;
  size?: AvatarSize;
  /** A white ring, for an avatar overlapping something or sitting on a cover. */
  ring?: boolean;
  className?: string;
  /**
   * Set when a sibling element already names the person (the feed card's
   * "Sara thanked Nima" line), so the avatar is not announced twice.
   */
  decorative?: boolean;
  title?: string;
}

/**
 * Initials on a tinted circle.
 *
 * This is the NORMAL rendering, not a fallback: only a minority of the live
 * directory has a photo, so most people in this product are two letters in a
 * circle, forever. That fact drove three decisions:
 *
 *  - the tint is derived from the user id with FNV-1a, so it is identical on
 *    every device and every session and becomes a real recognition cue;
 *  - the eight pairs are dark-on-light rather than white-on-saturated, which is
 *    what lets them sit in a paper design without becoming the loudest thing on
 *    a page of white cards;
 *  - initials come from grapheme segmentation with Persian honorifics dropped
 *    and ZWNJ treated as part of a word — "علی‌رضا احمدی" is a two-word name
 *    that yields "عا", not a three-word name that yields "عر".
 *
 * `avatarUrl` may 404 (the directory's photo attribute goes stale), so a failed
 * image silently becomes the initials rather than a broken-image glyph.
 */
export function Avatar({
  user,
  size = 34,
  ring = false,
  className,
  decorative = false,
  title,
}: AvatarProps) {
  const [failed, setFailed] = useState(false);

  const { text, full } = initialsFor(user.displayName, user.samAccountName);
  const tint = avatarHueIndex(user.id);
  const glyphCount = Array.from(text).length;
  const label = title ?? full ?? user.displayName;

  const shell = cn(
    'relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full',
    'select-none align-middle',
    ring && 'ring-2 ring-surface',
    className,
  );

  const dimensions = { width: size, height: size } as const;

  if (user.avatarUrl && !failed) {
    return (
      <img
        src={avatarSrc(user.avatarUrl)}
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
        // Both halves of the pair come from the theme layer together. Reading
        // only the background and picking a foreground here is how one of the
        // eight ends up below AA without anybody noticing.
        backgroundColor: `var(--k-avatar-${tint}-bg)`,
        color: `var(--k-avatar-${tint}-fg)`,
      }}
    >
      <span
        className="font-bold"
        style={{
          fontSize: initialsFontSize(size, glyphCount),
          // Persian initials are wider than Latin ones; a hair of negative
          // tracking keeps two graphemes inside a 22px circle.
          letterSpacing: glyphCount > 1 ? '-0.02em' : '0',
          lineHeight: 1,
        }}
      >
        {text}
      </span>
    </span>
  );
}
