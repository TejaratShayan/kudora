/**
 * What is new, and how the app knows somebody has already been told.
 *
 * ── Why a release id and not the version or the commit ───────────────────────
 *
 * `__APP_VERSION__` moves on every version bump and `__APP_COMMIT__` moves on
 * every commit, and neither means "there is something worth a person's
 * attention". A typo fix would open a dialog in front of eighty people. This is
 * a deliberate, hand-written identifier: it changes when somebody decides it
 * should, and the notes below change with it.
 *
 * ── Why the notes are keys rather than sentences ─────────────────────────────
 *
 * They are shown to a bilingual company. A release note in English only is a
 * release note half the company scrolls past, and this product has spent a lot
 * of effort on not doing that elsewhere.
 */
export const CURRENT_RELEASE = '2026.09' as const;

/**
 * Translation keys under `release.<id>.*`, in the order they are shown.
 *
 * Three is the ceiling on purpose. A dialog that opens unasked has one job —
 * say what changed, then get out of the way — and a list of nine turns it into
 * something people dismiss without reading, which is worse than not showing it.
 */
export interface ReleaseHighlight {
  /** Translation key under `release.<id>.<key>.{title,body}`. */
  readonly key: string;
  /** A NavIcon name, so each item is recognisable before it is read. */
  readonly icon: string;
}

export const RELEASE_HIGHLIGHTS: readonly ReleaseHighlight[] = [
  { key: 'personnel', icon: 'personnel' },
  { key: 'privateWall', icon: 'wall' },
  { key: 'dates', icon: 'celebrations' },
];
