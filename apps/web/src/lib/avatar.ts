/**
 * Initials-avatar derivation.
 *
 * Only 11% of the live directory has a photo (schema comment on
 * `User.hasDirectoryPhoto`), so a generated avatar is what the product looks
 * like — not a fallback state. That changes the requirements: the colour has to
 * be stable across sessions and devices, distinct enough to identify someone at
 * 24px in a feed, and it must never borrow marigold or sky, which are wallet
 * semantics (DESIGN.md §1).
 */

import { API_BASE } from '@/data/http/client';

const HUE_COUNT = 8; // must match avatarHues.length in src/theme/local-tokens.ts

/**
 * FNV-1a. Chosen over "sum the char codes" because ids are uuidv7: they share a
 * long timestamp prefix, and a weak hash would give everyone who joined in the
 * same minute the same colour.
 */
function fnv1a(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Stable 0..7 bucket for a user id. */
export function avatarHueIndex(userId: string): number {
  return fnv1a(userId) % HUE_COUNT;
}

const segmenter =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

/** First user-perceived character — not `str[0]`, which splits surrogate pairs. */
function firstGrapheme(word: string): string {
  if (!word) return '';
  if (segmenter) {
    for (const s of segmenter.segment(word)) return s.segment;
    return '';
  }
  return Array.from(word)[0] ?? '';
}

/**
 * Tokens that are not part of a person's name for initials purposes.
 * Persian honorifics and the Arabic definite article show up constantly in AD
 * `displayName` values and would otherwise produce a wall of identical "دک"
 * avatars.
 */
const DROPPED = new Set([
  'مهندس',
  'دکتر',
  'استاد',
  'آقای',
  'خانم',
  'سید',
  'سیده',
  'حاج',
  'dr',
  'dr.',
  'eng',
  'eng.',
  'mr',
  'mr.',
  'mrs',
  'ms',
  'prof',
  'prof.',
  'the',
  'de',
  'van',
  'von',
  'al',
]);

/**
 * ZWNJ (U+200C) joins parts of one Persian word ("علی‌رضا" is ONE name), so it
 * must not be treated as a word separator — splitting on it would yield "عر"
 * for a person called Alireza Ahmadi instead of "عا".
 */
const SEPARATORS = /[\s ._\-–—,()[\]]+/u;

export interface InitialsResult {
  /** 1 or 2 graphemes. */
  text: string;
  /** Full name, for aria-label / title. */
  full: string;
}

/**
 * Up to two initials: first name + last name, never the middle. Falls back
 * through displayName -> samAccountName -> "?" so it can never render empty.
 */
export function initialsFor(displayName: string, fallback?: string): InitialsResult {
  const source = (displayName || fallback || '').trim();
  if (!source) return { text: '؟', full: '' };

  const words = source
    .split(SEPARATORS)
    .map((w) => w.trim())
    .filter((w) => w.length > 0 && !DROPPED.has(w.toLowerCase()));

  const usable = words.length > 0 ? words : [source];

  if (usable.length === 1) {
    return { text: upper(firstGrapheme(usable[0] ?? '')), full: source };
  }

  const first = firstGrapheme(usable[0] ?? '');
  const last = firstGrapheme(usable[usable.length - 1] ?? '');
  return { text: upper(`${first}${last}`), full: source };
}

/**
 * Latin initials read as initials only in caps; Persian has no case, so this is
 * a no-op there. The length guard exists because a few mappings expand — German
 * ß uppercases to SS — and a third glyph would break the circle's fit.
 */
function upper(text: string): string {
  const up = text.toUpperCase();
  return Array.from(up).length === Array.from(text).length ? up : text;
}

/**
 * Initials sit in a circle, so the glyph box has to scale with the circle and
 * shrink again for two wide Persian graphemes. Measured against "شم" (the
 * widest common Persian pair) and "WM" at 24px, which is the tightest size the
 * app uses.
 */
export function initialsFontSize(sizePx: number, glyphCount: number): number {
  const base = sizePx * (glyphCount > 1 ? 0.38 : 0.46);
  return Math.max(9, Math.round(base));
}

/**
 * Where the browser should actually fetch an avatar from.
 *
 * The API stores `avatarUrl` as a ROOT-RELATIVE path — `/api/v1/users/<id>/avatar?v=…`
 * — which an `<img>` resolves against the page's own origin. That is right when
 * one host serves both the app and the API, and wrong the moment they are split:
 * the app is on kudora.tejaratshayan.com and the API on kudora-api.…, so the
 * browser asked the web host for a path only the API host serves. The image
 * loaded perfectly when pasted into an address bar (that IS the API host) and
 * never loaded inside the app, which is a confusing pair of facts to be handed.
 *
 * Fixed here rather than by minting an absolute URL server-side, because
 * `avatarUrl` is a stored column: baking today's public hostname into it would
 * turn a DNS change into a data migration.
 *
 * The stored value carries the `/api/v1` prefix and `API_BASE` ends with it, so
 * the prefix is dropped before joining or the path arrives doubled. Absolute and
 * `data:` URLs — the mock client's fixtures — are returned untouched.
 *
 * `base` is a parameter rather than only a module read because the bug lives in
 * the SPLIT-origin case, and under test VITE_API_BASE is unset — so a test that
 * relies on the ambient value exercises single-origin, where the broken version
 * and the fixed one return the same string. It passed against both until the
 * base was made injectable.
 */
export function avatarSrc(avatarUrl: string, base: string = API_BASE): string {
  if (/^(https?:)?\/\//.test(avatarUrl) || avatarUrl.startsWith('data:')) return avatarUrl;
  return `${base}${avatarUrl.replace(/^\/api\/v1/, '')}`;
}
