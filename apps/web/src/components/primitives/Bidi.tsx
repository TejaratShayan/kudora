import type { ReactNode } from 'react';

/**
 * Isolates a run of text whose direction is not known in advance.
 *
 * ── The bug this fixes ───────────────────────────────────────────────────────
 *
 * A colleague called "Kaveh D." rendered in the Persian directory as ".Kaveh D".
 * Nothing was reversed — the Unicode bidirectional algorithm did exactly what it
 * is specified to do. A full stop is DIRECTIONALLY NEUTRAL, so it takes the
 * direction of the paragraph around it, and in an RTL paragraph that puts it on
 * the left of the Latin run it was meant to follow.
 *
 * The same rule mangles anything mixed: a job title beside a department, an
 * email in a sentence, a username in a row of Persian. It cannot be fixed by
 * flipping `dir` — the paragraph really is Persian — and it cannot be fixed by
 * reordering the JSX, because the reordering happens at render time inside the
 * browser.
 *
 * `<bdi>` is the element specified for it: it isolates its contents so the
 * surrounding paragraph cannot reorder them, and the run gets its own direction
 * from its own first strong character. Every piece of text in this app that
 * comes from Active Directory — names, titles, departments, usernames, emails —
 * goes through here, because none of it is known to be Persian OR Latin.
 *
 * Amounts already did this (see `Amount`), which is why "۳۴۰ᵏ" has always been
 * right while names were not: the rule was known and applied in one place only.
 */
export function Bidi({ children, className }: { children: ReactNode; className?: string }) {
  return <bdi className={className}>{children}</bdi>;
}
