import { tagPalette } from '@kudora/shared';

/**
 * A tag's colour pair, resolved from its SLUG.
 *
 * It deliberately does not read `TagDto.color`, and that is a fix rather than an
 * omission. That column is an admin-editable free-text string: the API returns a
 * hex value (`#C89434`), while the development fixtures carry hue NAMES
 * (`marigold`). Any component matching on one of those renders correctly against
 * the mock and grey against the real API — a defect that cannot be caught in
 * development, because development is precisely the environment where it works.
 *
 * Colour now comes from the slug, which both sides agree on, and always resolves
 * to a pair from the theme whose foreground is known to clear AA on its own
 * background. An admin can no longer type a colour that fails a contrast check.
 */

type TagKey = keyof typeof tagPalette;

const KEYS = Object.keys(tagPalette) as TagKey[];

/**
 * The handoff names five tags; the seeded catalogue names six, and two of them
 * spell the same idea differently. Aliases are listed rather than inferred so
 * that renaming a tag in the admin screen cannot silently change its colour.
 */
const ALIASES: Record<string, TagKey> = {
  ownership: 'ownership',
  mentoring: 'mentoring',
  craft: 'craft',
  craftsmanship: 'craft',
  customer: 'customer',
  'customer-obsession': 'customer',
  teamwork: 'teamwork',
};

/** FNV-1a — the same hash the avatars use, for the same reason: stability. */
function fnv1a(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * Tags the admin invents get a stable pair from the same five, hashed on the
 * slug. Reusing a colour is fine — a tag is always shown with its label — and it
 * is strictly better than inventing a sixth hue nobody has checked.
 */
export function tagKeyFor(slug: string): TagKey {
  const known = ALIASES[slug];
  if (known !== undefined) return known;
  return KEYS[fnv1a(slug) % KEYS.length] ?? 'ownership';
}

/** CSS custom properties, so no hex is ever carried through a prop. */
export function tagTint(slug: string): { background: string; color: string } {
  const key = tagKeyFor(slug);
  return { background: `var(--k-tag-${key}-bg)`, color: `var(--k-tag-${key}-fg)` };
}

/** Just the foreground — the board direction sets tags as bare uppercase text. */
export function tagInk(slug: string): string {
  return `var(--k-tag-${tagKeyFor(slug)}-fg)`;
}
