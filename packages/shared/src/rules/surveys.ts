/**
 * Survey scoring and k-anonymity (feature 9).
 *
 * Pure functions, no I/O, so the rule that decides whether a result is safe to show
 * can be tested exhaustively rather than inferred from a passing integration test.
 *
 * THE ONE THING TO UNDERSTAND: withholding a result is the DEFAULT, and revealing it
 * is the exception that has to be earned. Every function here is written so that a
 * missing argument, an empty list or an unexpected shape ends in "not enough
 * responses" rather than in a number. Getting this backwards — defaulting to reveal
 * and suppressing on a check — means the first bug leaks somebody's answers.
 */

export const SURVEY_DEFAULTS = {
  /**
   * Below this many responses an aggregate is withheld ENTIRELY.
   *
   * Not rounded, not "fewer than 5", not a percentage: in a team of six, "80% agree"
   * with four responses names people, and so does the absence of a bucket when the
   * others are shown. Five is the usual floor for workplace survey tooling and is
   * defensible to the people answering, which matters more than the exact number.
   */
  minResponsesToReveal: 5,
  /** SCALE questions are 1–5 unless a question says otherwise. */
  scaleMin: 1,
  scaleMax: 5,
} as const;

/** Basis points, so a mean stays an Int. 420 = 4.20 out of 5. */
export const SCORE_SCALE = 100;

export interface AggregateInput {
  /** How many people answered this question. */
  responses: number;
  /** The reveal floor for THIS survey, snapshotted when it was created. */
  minResponsesToReveal: number;
}

export type RevealDecision =
  | { reveal: true }
  | { reveal: false; reason: 'BELOW_FLOOR'; responses: number; required: number };

/**
 * Whether an aggregate may be shown at all.
 *
 * Returns a REASON rather than a boolean so the admin screen can say "3 more
 * responses needed" instead of rendering an unexplained blank — the difference
 * between a product that looks broken and one that looks careful.
 */
export function canReveal(input: AggregateInput): RevealDecision {
  const required = Math.max(2, Math.trunc(input.minResponsesToReveal));
  const responses = Number.isFinite(input.responses) ? Math.trunc(input.responses) : 0;

  if (responses < required) {
    return { reveal: false, reason: 'BELOW_FLOOR', responses, required };
  }
  return { reveal: true };
}

/**
 * Mean of a set of scale answers, in basis points, rounded half-up.
 *
 * Integer arithmetic throughout: a float mean would reintroduce the rounding
 * ambiguity the whole codebase avoids for coins, and a survey score that renders as
 * 4.199999999999999 undermines confidence in every other number on the page.
 */
export function meanScore(values: readonly number[]): number | null {
  const usable = values.filter((v) => Number.isFinite(v));
  if (usable.length === 0) return null;

  const total = usable.reduce((sum, v) => sum + v, 0);
  return Math.floor((total * SCORE_SCALE) / usable.length + 0.5);
}

/** `420` → `"4.20"`. Formatting lives with the scale that produced it. */
export function formatScore(score: number): string {
  return (score / SCORE_SCALE).toFixed(2);
}

export interface Tally {
  bucket: string;
  count: number;
}

/**
 * Counts per bucket, highest first, with ties broken by bucket name.
 *
 * Deterministic ordering matters more than it looks: "top rated" awards an
 * achievement, and an achievement that depends on which row the database returned
 * first is one that changes when nothing changed.
 */
export function tally(values: readonly string[]): Tally[] {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);

  return [...counts]
    .map(([bucket, count]) => ({ bucket, count }))
    .sort((a, b) => b.count - a.count || a.bucket.localeCompare(b.bucket));
}

// ─────────────────────────────────────────────────────────────────────────────
// Achievement criteria (M5)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The survey-derived criteria kinds, extending `Badge.criteria` rather than forming
 * a parallel system — which was the instruction, and which means awarding runs
 * through the `SystemGrant` path already proven by the celebration tests.
 */
export type SurveyCriteriaKind =
  | 'SURVEY_TOP_RATED'
  | 'SURVEY_PARTICIPATION'
  | 'SURVEY_SCORE_THRESHOLD';

export interface SurveyCriteria {
  kind: SurveyCriteriaKind;
  /** Which survey, by slug. Absent means "any survey scored in this season". */
  surveySlug?: string;
  /** SURVEY_TOP_RATED: how many of the top nominees are awarded. Default 1. */
  topN?: number;
  /** SURVEY_PARTICIPATION: how many surveys answered. Default 1. */
  threshold?: number;
  /** SURVEY_SCORE_THRESHOLD: minimum mean, in basis points (420 = 4.20). */
  minScore?: number;
  /**
   * Kudos paid with the badge. Optional and usually absent: most achievements are
   * recognition, not payment, and paying for every one would make the badge the
   * boring part.
   */
  rewardKudos?: number;
}

export function isSurveyCriteria(value: unknown): value is SurveyCriteria {
  if (typeof value !== 'object' || value === null) return false;
  const kind = (value as { kind?: unknown }).kind;
  return (
    kind === 'SURVEY_TOP_RATED' ||
    kind === 'SURVEY_PARTICIPATION' ||
    kind === 'SURVEY_SCORE_THRESHOLD'
  );
}

export interface NomineeStanding {
  userId: string;
  count: number;
}

/**
 * Who a SURVEY_TOP_RATED badge goes to.
 *
 * TIES ARE INCLUDED, not truncated. If three people tie for second on a topN of 2,
 * all three are awarded: cutting the list at N would mean an achievement decided by
 * sort order among equals, which is indefensible the first time somebody asks why
 * they missed out.
 *
 * The k-anonymity floor applies here too — a "most helpful colleague" award decided
 * by two responses is not an award, it is two people's opinion with a badge on it.
 */
export function topRated(
  standings: readonly NomineeStanding[],
  options: { topN: number; totalResponses: number; minResponsesToReveal: number },
): string[] {
  if (!canReveal({
    responses: options.totalResponses,
    minResponsesToReveal: options.minResponsesToReveal,
  }).reveal) {
    return [];
  }

  const ranked = [...standings]
    .filter((s) => s.count > 0)
    .sort((a, b) => b.count - a.count || a.userId.localeCompare(b.userId));

  const topN = Math.max(1, Math.trunc(options.topN));
  const cutoff = ranked[topN - 1]?.count;
  if (cutoff === undefined) return ranked.map((s) => s.userId);

  return ranked.filter((s) => s.count >= cutoff).map((s) => s.userId);
}

// ─────────────────────────────────────────────────────────────────────────────
// Nomination candidates
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fewer than this and it is not a vote. One candidate is an announcement with a
 * form attached; the editor and the API both refuse it.
 */
export const MIN_NOMINATION_CANDIDATES = 2;

/**
 * Who a PEER_NOMINATION question may name — or `null`, meaning everyone.
 *
 * ── Why null and not a list of everybody ────────────────────────────────────
 *
 * The editor shows every employee ticked by default, and saving that unchanged
 * stores `null` rather than seventy ids. `null` is resolved when somebody
 * ANSWERS, so a colleague who joins after the survey was written is still a
 * candidate — which is what "everyone" means to the person who left every box
 * ticked. An explicit list is stored only once an administrator has actually
 * narrowed it, and then it means exactly those people, deliberately: a
 * shortlist of five finalists must not quietly grow a sixth.
 *
 * Shared because three places read it — the editor, the employee's picker and
 * the API's check on the answer — and a shape two of them agreed on and the
 * third did not would let the picker offer somebody the server then refuses.
 */
export function nominationCandidates(options: unknown): string[] | null {
  if (typeof options !== 'object' || options === null) return null;
  const list = (options as { candidates?: unknown }).candidates;
  if (!Array.isArray(list)) return null;
  return [...new Set(list.filter((id): id is string => typeof id === 'string'))];
}
