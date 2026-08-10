/**
 * The forbidden-word check.
 *
 * WHOLE WORDS, case-insensitively, and never substrings. A substring blocklist
 * is the classic version of this feature and it is the broken one: it makes
 * "class" unsendable because of the word inside it, and it makes somebody's
 * surname unmentionable. The people who hit that are always the people least
 * able to explain why the button stopped working.
 *
 * THIS IS A COURTESY, NOT A CONTROL. It runs in the browser so a person gets a
 * kind, immediate message instead of a rejection after they pressed send. The
 * server has to run the same check, because anything that only runs here can be
 * skipped by not running here.
 */

/**
 * Unicode-aware word splitting.
 *
 * `\b` and `\w` are ASCII-only in JavaScript, so a `\b`-based check silently
 * fails to match any Persian word at all — which would make the feature look
 * like it worked in English and quietly do nothing in the locale most of this
 * company reads. Splitting on non-letters with the `u` flag is what makes it
 * work in both scripts.
 */
const NON_WORD = /[^\p{L}\p{N}‌]+/u;

/** ZWNJ joins parts of one Persian word, so it is a word character here. */
function words(text: string): string[] {
  return text
    .toLocaleLowerCase()
    .split(NON_WORD)
    .filter((word) => word.length > 0);
}

/**
 * Every forbidden word present in the message, in the order the ADMIN listed
 * them — so the message names them predictably rather than in whatever order
 * they happened to appear in the text.
 */
export function findForbidden(message: string, forbidden: readonly string[]): string[] {
  if (forbidden.length === 0) return [];

  const present = new Set(words(message));
  const hits: string[] = [];

  for (const entry of forbidden) {
    const normalised = entry.trim().toLocaleLowerCase();
    if (normalised.length === 0) continue;

    /**
     * A multi-word entry ("out of office") is matched as a PHRASE against the
     * normalised text rather than word by word, because splitting it would
     * forbid each of its words on its own — which is a much bigger ban than the
     * admin asked for.
     */
    const parts = words(normalised);
    if (parts.length > 1) {
      if (words(message).join(' ').includes(parts.join(' '))) hits.push(entry);
      continue;
    }

    const single = parts[0];
    if (single !== undefined && present.has(single)) hits.push(entry);
  }

  return hits;
}
