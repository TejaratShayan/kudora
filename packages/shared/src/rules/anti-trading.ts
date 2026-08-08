/**
 * Anti-trading rules.
 *
 * THE PROBLEM
 * Kudos are already non-transferable: the giving allowance can only be given away,
 * the earned balance can only be spent on rewards, and nothing ever moves earned
 * back into giving. So nobody can re-gift what they were given.
 *
 * That is not sufficient. The monthly allowance is free and expires unspent, so a
 * reciprocal pair — "give me 100 and I'll give you 100" — costs both people
 * literally nothing and hands both of them real spendable rewards. Detection alone
 * is a poor answer: it needs a human to adjudicate ambiguous cases, it punishes
 * after the fact, and colluding pairs simply learn the thresholds.
 *
 * THE APPROACH
 * Remove the payoff instead of policing the behaviour. Only the first N Kudos
 * received from any ONE colleague per season become spendable. Beyond that the
 * recognition still posts, still appears on the feed, and still counts as
 * appreciation — it just buys nothing.
 *
 * A genuine relationship is unaffected: being thanked repeatedly by the same person
 * is normal and still visible. What disappears is the arbitrage.
 *
 * Detection is kept as a secondary, advisory layer for the moderation queue (§6.2)
 * so admins can see patterns — never as the primary defence.
 */

export const ANTI_TRADING_DEFAULTS = {
  /**
   * Master switch for the per-pair cap, admin-editable.
   *
   * Deliberately separate from setting the cap to 0. Both disable enforcement, but
   * "enabled: false" is a temporary, auditable posture — you turn it off to
   * investigate a false positive and turn it back on — whereas a cap of 0 is a
   * policy statement that reads, a year later, as if nobody ever thought about it.
   */
  enabled: true,

  /**
   * Spendable Kudos creditable from any single colleague per season.
   * At a 500/month allowance and a quarterly season, 150 is roughly one generous
   * recognition a month from the same person — comfortably above genuine use and
   * far below what trading would need to be worthwhile.
   * Admin-editable; 0 disables the cap.
   */
  pairSpendableCapPerSeason: 150,

  /** Reciprocity at or above this, with enough volume, is worth a human look. */
  reciprocityReviewScore: 0.8,
  /** Minimum exchanges before reciprocity means anything statistically. */
  reciprocityMinExchanges: 10,
  /** A reply this fast, combined with high reciprocity, escalates the flag. */
  fastReciprocationMinutes: 15,

  /** Giving this share of the allowance inside the dumping window is a signal. */
  dumpingShareOfAllowance: 0.6,
  /** Days before period close that count as the dumping window. */
  dumpingWindowDays: 3,
} as const;

/**
 * Widened to `number` deliberately. `typeof ANTI_TRADING_DEFAULTS` on an `as const`
 * object gives each field a LITERAL type (e.g. `150`), so a runtime value loaded
 * from the admin-editable Setting table would not typecheck — defeating the whole
 * point of the thresholds being configurable.
 */
export interface AntiTradingThresholds {
  pairSpendableCapPerSeason: number;
  reciprocityReviewScore: number;
  reciprocityMinExchanges: number;
  fastReciprocationMinutes: number;
  dumpingShareOfAllowance: number;
  dumpingWindowDays: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// The cap
// ─────────────────────────────────────────────────────────────────────────────

export interface PairCapInput {
  /** Face value of this recognition to the receiver: amount + multiplier bonus. */
  faceValue: number;
  /** Spendable Kudos already credited to this receiver from this sender this season. */
  alreadySpendable: number;
  /** Cap per sender per season. <= 0 disables the cap entirely. */
  cap: number;
}

export interface PairCapResult {
  /** Credited to the earned wallet. */
  spendable: number;
  /** Clawed back, recorded as a PAIR_CAP_FORFEIT ledger entry. */
  forfeited: number;
}

/**
 * Splits a recognition's face value into the part that becomes spendable and the
 * part the pair cap forfeits.
 *
 * Guarantees, all covered by tests:
 *   - spendable + forfeited === faceValue  (nothing vanishes unaccounted for)
 *   - both parts are always >= 0, even if an admin lowers the cap below history
 *   - cap <= 0 means unlimited, not "block everything"
 */
export function applyPairCap({ faceValue, alreadySpendable, cap }: PairCapInput): PairCapResult {
  if (cap <= 0) return { spendable: faceValue, forfeited: 0 };

  const headroom = Math.max(0, cap - alreadySpendable);
  const spendable = Math.min(faceValue, headroom);
  return { spendable, forfeited: faceValue - spendable };
}

// ─────────────────────────────────────────────────────────────────────────────
// Advisory detection — moderation signals only, never a block
// ─────────────────────────────────────────────────────────────────────────────

export interface PairFlow {
  /** Kudos sent from A to B this season. */
  aToB: number;
  /** Kudos sent from B to A this season. */
  bToA: number;
  /** Total recognitions between them, both directions. */
  exchangeCount: number;
  /** Shortest gap between receiving and thanking back, in minutes. */
  fastestReplyMinutes?: number | null;
}

/**
 * How evenly Kudos flow both ways between two people, from 0 (one-directional) to
 * 1 (perfectly balanced). Balance alone is not evidence of anything — reciprocal
 * appreciation between close collaborators is normal and healthy. It only matters
 * combined with volume, which is why `suspicionLevel` requires both.
 */
export function reciprocityScore({
  aToB,
  bToA,
}: {
  aToB: number;
  bToA: number;
  // Accepted but unused, so a full PairFlow can be passed straight through
  // without TypeScript's excess-property check rejecting the object literal.
  exchangeCount?: number;
  fastestReplyMinutes?: number | null;
}): number {
  const total = aToB + bToA;
  if (total <= 0) return 0;
  const smaller = Math.min(aToB, bToA);
  const larger = Math.max(aToB, bToA);
  if (larger <= 0) return 0;
  return smaller / larger;
}

export type SuspicionLevel = 'none' | 'review' | 'high';

/**
 * Advisory rating for the moderation queue. Deliberately conservative: it takes
 * BOTH sustained volume AND near-perfect balance to raise anything, because the
 * cost of wrongly accusing someone of gaming a gratitude tool is high and the cost
 * of missing a case is low — the cap already removed the reward.
 */
export function suspicionLevel(
  flow: PairFlow,
  t: AntiTradingThresholds = ANTI_TRADING_DEFAULTS,
): SuspicionLevel {
  if (flow.exchangeCount < t.reciprocityMinExchanges) return 'none';

  const score = reciprocityScore(flow);
  if (score < t.reciprocityReviewScore) return 'none';

  const fast =
    flow.fastestReplyMinutes != null && flow.fastestReplyMinutes <= t.fastReciprocationMinutes;

  return fast ? 'high' : 'review';
}

export interface DumpingInput {
  /** Kudos given inside the dumping window. */
  givenInWindow: number;
  /** The user's allowance for the period. */
  allowance: number;
  /** Days left before the period closes. */
  daysRemaining: number;
  thresholds?: AntiTradingThresholds;
}

/**
 * "Spend it before it expires" behaviour. Worth surfacing to admins as a nudge
 * signal — a burst of last-minute giving usually means the reminders came too
 * late, not that someone is cheating.
 */
export function isEndOfPeriodDumping({
  givenInWindow,
  allowance,
  daysRemaining,
  thresholds = ANTI_TRADING_DEFAULTS,
}: DumpingInput): boolean {
  if (allowance <= 0) return false;
  if (daysRemaining > thresholds.dumpingWindowDays) return false;
  return givenInWindow / allowance >= thresholds.dumpingShareOfAllowance;
}
