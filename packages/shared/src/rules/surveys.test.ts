import { describe, expect, it } from 'vitest';

import {
  nominationCandidates,
  SCORE_SCALE,
  SURVEY_DEFAULTS,
  canReveal,
  formatScore,
  isSurveyCriteria,
  meanScore,
  tally,
  topRated,
} from './surveys.js';

/**
 * Survey scoring and k-anonymity.
 *
 * The bias under test throughout: WITHHOLDING IS THE DEFAULT. A bug, an empty list,
 * a nonsense argument — every one of them must end in "not enough responses" rather
 * than in a number, because the failure mode on the other side is publishing four
 * colleagues' opinions in a team of six.
 */

describe('canReveal — the k-anonymity gate', () => {
  it('reveals once the floor is met', () => {
    expect(canReveal({ responses: 5, minResponsesToReveal: 5 })).toEqual({ reveal: true });
  });

  it('WITHHOLDS one response below the floor', () => {
    expect(canReveal({ responses: 4, minResponsesToReveal: 5 })).toEqual({
      reveal: false,
      reason: 'BELOW_FLOOR',
      responses: 4,
      required: 5,
    });
  });

  it('says how many more are needed, so the screen is not an unexplained blank', () => {
    const decision = canReveal({ responses: 2, minResponsesToReveal: 5 });
    expect(decision.reveal).toBe(false);
    if (!decision.reveal) expect(decision.required - decision.responses).toBe(3);
  });

  it('withholds on zero responses', () => {
    expect(canReveal({ responses: 0, minResponsesToReveal: 5 }).reveal).toBe(false);
  });

  it('REFUSES TO HONOUR A FLOOR OF 1 — that is not anonymity', () => {
    // A single response wearing a percentage. The floor is clamped to 2 whatever
    // the caller asks for, matching the CHECK constraint on the column.
    expect(canReveal({ responses: 1, minResponsesToReveal: 1 }).reveal).toBe(false);
    expect(canReveal({ responses: 2, minResponsesToReveal: 1 }).reveal).toBe(true);
  });

  it('withholds when the response count is nonsense rather than assuming the best', () => {
    expect(canReveal({ responses: Number.NaN, minResponsesToReveal: 5 }).reveal).toBe(false);
    expect(canReveal({ responses: Number.POSITIVE_INFINITY, minResponsesToReveal: 5 }).reveal).toBe(
      false,
    );
  });

  it('truncates a fractional count downward, never up', () => {
    // 4.9 responses is 4 responses.
    expect(canReveal({ responses: 4.9, minResponsesToReveal: 5 }).reveal).toBe(false);
  });

  it('uses the survey’s own floor, not the company default', () => {
    // A survey promised a floor of 10 keeps it even if the company default drops.
    expect(canReveal({ responses: 7, minResponsesToReveal: 10 }).reveal).toBe(false);
    expect(canReveal({ responses: 7, minResponsesToReveal: SURVEY_DEFAULTS.minResponsesToReveal }).reveal).toBe(true);
  });
});

describe('meanScore', () => {
  it('returns basis points so the mean stays an integer', () => {
    expect(meanScore([4, 5, 4])).toBe(433); // 4.333… → 4.33
    expect(meanScore([5, 5, 5])).toBe(5 * SCORE_SCALE);
  });

  it('rounds half up, deterministically', () => {
    // 4.125 → 413, not 412. Same rule as applyMultiplier, for the same reason.
    expect(meanScore([4, 4, 4, 4.5])).toBe(413);
  });

  it('returns null for no answers rather than 0, which would read as "terrible"', () => {
    expect(meanScore([])).toBeNull();
  });

  it('ignores non-finite values instead of poisoning the mean to NaN', () => {
    expect(meanScore([4, Number.NaN, 5])).toBe(450);
  });

  it('formats back to two decimals', () => {
    expect(formatScore(433)).toBe('4.33');
    expect(formatScore(500)).toBe('5.00');
  });
});

describe('tally', () => {
  it('counts per bucket, highest first', () => {
    expect(tally(['yes', 'no', 'yes', 'yes', 'no'])).toEqual([
      { bucket: 'yes', count: 3 },
      { bucket: 'no', count: 2 },
    ]);
  });

  it('BREAKS TIES DETERMINISTICALLY, so an award cannot change when nothing did', () => {
    const first = tally(['b', 'a']);
    const second = tally(['a', 'b']);
    expect(first).toEqual(second);
    expect(first[0]?.bucket).toBe('a');
  });

  it('is empty for no values', () => {
    expect(tally([])).toEqual([]);
  });
});

describe('topRated — who gets the badge', () => {
  const enough = { totalResponses: 10, minResponsesToReveal: 5 };

  it('awards the single top nominee', () => {
    expect(
      topRated([{ userId: 'a', count: 7 }, { userId: 'b', count: 3 }], { topN: 1, ...enough }),
    ).toEqual(['a']);
  });

  it('INCLUDES EVERYONE TIED AT THE CUTOFF rather than truncating at N', () => {
    // Three people tie for second on a topN of 2. Cutting the list would make the
    // award depend on sort order among equals — indefensible the first time
    // somebody asks why they missed out.
    const standings = [
      { userId: 'a', count: 9 },
      { userId: 'b', count: 4 },
      { userId: 'c', count: 4 },
      { userId: 'd', count: 4 },
      { userId: 'e', count: 1 },
    ];
    expect(topRated(standings, { topN: 2, ...enough })).toEqual(['a', 'b', 'c', 'd']);
  });

  it('AWARDS NOBODY when the survey is below the k-anonymity floor', () => {
    // "Most helpful colleague" decided by two responses is two people's opinion
    // with a badge on it.
    expect(
      topRated([{ userId: 'a', count: 2 }], {
        topN: 1,
        totalResponses: 3,
        minResponsesToReveal: 5,
      }),
    ).toEqual([]);
  });

  it('ignores nominees with no nominations', () => {
    expect(
      topRated([{ userId: 'a', count: 3 }, { userId: 'b', count: 0 }], { topN: 2, ...enough }),
    ).toEqual(['a']);
  });

  it('returns everyone when there are fewer nominees than topN', () => {
    expect(topRated([{ userId: 'a', count: 2 }], { topN: 5, ...enough })).toEqual(['a']);
  });

  it('treats a topN of 0 or negative as 1 rather than awarding nobody by accident', () => {
    expect(topRated([{ userId: 'a', count: 3 }], { topN: 0, ...enough })).toEqual(['a']);
  });

  it('is empty when nobody was nominated', () => {
    expect(topRated([], { topN: 1, ...enough })).toEqual([]);
  });
});

describe('isSurveyCriteria', () => {
  it('recognises the three survey kinds', () => {
    expect(isSurveyCriteria({ kind: 'SURVEY_TOP_RATED' })).toBe(true);
    expect(isSurveyCriteria({ kind: 'SURVEY_PARTICIPATION' })).toBe(true);
    expect(isSurveyCriteria({ kind: 'SURVEY_SCORE_THRESHOLD' })).toBe(true);
  });

  it('rejects the pre-existing kinds, which are scored elsewhere', () => {
    expect(isSurveyCriteria({ kind: 'GIVEN_COUNT', threshold: 1 })).toBe(false);
    expect(isSurveyCriteria({ kind: 'TAG_COUNT' })).toBe(false);
  });

  it('rejects nonsense without throwing', () => {
    expect(isSurveyCriteria(null)).toBe(false);
    expect(isSurveyCriteria('SURVEY_TOP_RATED')).toBe(false);
    expect(isSurveyCriteria({})).toBe(false);
  });
});

describe('nominationCandidates', () => {
  it('reads null, an empty object and a missing key as EVERYONE', () => {
    expect(nominationCandidates(null)).toBeNull();
    expect(nominationCandidates({})).toBeNull();
    expect(nominationCandidates({ min: 1, max: 5 })).toBeNull();
  });

  it('returns an explicit shortlist, de-duplicated', () => {
    expect(nominationCandidates({ candidates: ['a', 'b', 'a'] })).toEqual(['a', 'b']);
  });

  it('drops anything that is not an id rather than trusting stored JSON', () => {
    expect(nominationCandidates({ candidates: ['a', 7, null, 'b'] })).toEqual(['a', 'b']);
  });
});
