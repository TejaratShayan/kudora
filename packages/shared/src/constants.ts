/**
 * Business rules from §5. These are DEFAULTS used to bootstrap the Setting table
 * on first run; after that the admin panel is authoritative and the database
 * value wins. Never read these constants directly in a request path — read the
 * Setting, or a rule change in the admin panel silently does nothing.
 */
export const KUDO_SYMBOL = 'ᵏ';

export const RECOGNITION_RULES = {
  minAmount: 5,
  maxAmount: 100,
  messageMinLength: 10,
  messageMaxLength: 500,
  minTags: 1,
  maxTags: 3,
  editWindowMinutes: 5,
  maxPerDay: 15,
  /** Anti-collusion: max recognitions to the SAME person in one month. */
  maxPerRecipientPerMonth: 5,
} as const;

export const ALLOWANCE_DEFAULTS = {
  monthlyAmount: 500,
  /** §1 — unused giving allowance expires; it does not roll over. */
  rollover: false,
  /** §5 — earned balance never expires unless an admin turns this on. */
  earnedExpiry: false,
} as const;

/** Multipliers are Int basis points so rounding is explicit. 10000 = x1.00. */
export const BPS_SCALE = 10_000;

/**
 * Face value is charged to the sender; the top-up is funded by the company pool
 * and posted as a separate BONUS ledger entry. Rounds half-up, deterministically.
 */
export function applyMultiplier(amount: number, multiplierBps: number): number {
  return Math.floor((amount * multiplierBps) / BPS_SCALE + 0.5);
}

export const REACTION_EMOJI = ['🎉', '👏', '🔥', '❤️'] as const;
export type ReactionEmoji = (typeof REACTION_EMOJI)[number];

export const SUPPORTED_LOCALES = ['en', 'fa'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export const RTL_LOCALES: readonly Locale[] = ['fa'];

export const isRtl = (locale: string): boolean =>
  RTL_LOCALES.includes(locale as Locale);

/** i18n text stored in Json columns (Tag.label, Reward.title, Department.name). */
export interface I18nText {
  en: string;
  fa: string;
}
