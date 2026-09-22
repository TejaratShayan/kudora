/**
 * Every notification the product can raise.
 *
 * ── Why this list is shared ──────────────────────────────────────────────────
 *
 * It was not, and the two copies drifted. The Prisma enum had fifteen entries
 * and the web's union had eleven — missing BIRTHDAY, ACHIEVEMENT_AWARDED,
 * SURVEY_OPEN and SURVEY_CLOSING. BIRTHDAY is not hypothetical: the celebrations
 * service writes one every time somebody has a birthday, and because the client
 * had never heard of it the type fell through the label switch to the generic
 * sentence and through the link switch to "not clickable". A birthday gift
 * arrived as "Something happened", with nowhere to go.
 *
 * Nothing failed. TypeScript was satisfied — it was checking the union against
 * itself — and the row was valid. The only way to catch it was to compare the
 * two lists, which is what `notification-types.test.ts` now does against the
 * schema file itself.
 *
 * Same shape as AUDIT_ACTIONS, for the same reason and after the same kind of
 * bug.
 */
export const NOTIFICATION_TYPES = [
  'RECOGNITION_RECEIVED',
  'RECOGNITION_REACTED',
  'RECOGNITION_COMMENTED',
  'BADGE_AWARDED',
  'REDEMPTION_STATUS',
  'ALLOWANCE_GRANTED',
  'ALLOWANCE_EXPIRING',
  'WISHLIST_AFFORDABLE',
  'NOMINATION_STATUS',
  'ANNIVERSARY',
  'BIRTHDAY',
  'ACHIEVEMENT_AWARDED',
  'SURVEY_OPEN',
  'SURVEY_CLOSING',
  'DIGEST',
] as const;

export type NotificationTypeName = (typeof NOTIFICATION_TYPES)[number];

/**
 * The ones anything actually writes today.
 *
 * The other ten are modelled and unraised. Kept in the enum because the schema
 * is the product's vocabulary rather than a log of what shipped, but worth
 * knowing when reading the label switch: most of its branches have never run.
 */
export const RAISED_NOTIFICATION_TYPES: readonly NotificationTypeName[] = [
  'RECOGNITION_RECEIVED',
  'BIRTHDAY',
  'ANNIVERSARY',
];
