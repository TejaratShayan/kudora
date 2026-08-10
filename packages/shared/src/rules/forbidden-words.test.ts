import { describe, expect, it } from 'vitest';

import { findForbidden } from './forbidden-words.js';

/**
 * The two ways this feature is usually broken, tested first.
 *
 * A blocklist that matches substrings bans words nobody banned, and one built
 * on `\b` matches nothing in Persian at all. Both bugs look like the feature
 * working, which is why they survive review.
 */
describe('findForbidden', () => {
  it('matches whole words, case-insensitively', () => {
    expect(findForbidden('This was Rubbish work', ['rubbish'])).toEqual(['rubbish']);
    expect(findForbidden('rubbish.', ['rubbish'])).toEqual(['rubbish']);
  });

  it('does NOT match a forbidden word inside a longer one', () => {
    // The canonical failure: "ass" inside "class", "hell" inside "shell".
    expect(findForbidden('a masterclass in patience', ['ass'])).toEqual([]);
    expect(findForbidden('she wrote the shell script', ['hell'])).toEqual([]);
  });

  it('matches Persian words, which an ASCII \\b would miss entirely', () => {
    expect(findForbidden('این کار افتضاح بود', ['افتضاح'])).toEqual(['افتضاح']);
    expect(findForbidden('این کار عالی بود', ['افتضاح'])).toEqual([]);
  });

  it('treats ZWNJ as part of a word, not a separator', () => {
    // "مسئولیت‌پذیری" is ONE word joined by a zero-width non-joiner. Splitting on
    // it would make the two halves independently bannable.
    expect(findForbidden('مسئولیت‌پذیری خوبی داشت', ['پذیری'])).toEqual([]);
    expect(findForbidden('مسئولیت‌پذیری خوبی داشت', ['مسئولیت‌پذیری'])).toEqual([
      'مسئولیت‌پذیری',
    ]);
  });

  it('matches a multi-word entry as a phrase, not as its separate words', () => {
    expect(findForbidden('he was out of office', ['out of office'])).toEqual(['out of office']);
    // "out" alone must not trip a phrase ban.
    expect(findForbidden('he sorted it out', ['out of office'])).toEqual([]);
  });

  it('reports every hit, in the order the admin listed them', () => {
    expect(findForbidden('bad and worse', ['worse', 'bad'])).toEqual(['worse', 'bad']);
  });

  it('is a no-op when nothing is forbidden', () => {
    expect(findForbidden('anything at all', [])).toEqual([]);
    expect(findForbidden('anything at all', ['   '])).toEqual([]);
  });
});
