/**
 * The catalogue of settings an admin may edit, and what a valid value looks like.
 *
 * WHY A REGISTRY AND NOT A GENERIC KEY/VALUE ENDPOINT. `Setting` is a `Json` column
 * keyed by an arbitrary string. A `PUT /settings/:key` over that table is a remote
 * code path into every business rule in the product: it would accept
 * `recognition.maxAmount = "banana"`, `allowance.monthlyAmount = -1`, or a brand-new
 * key `recogniton.maxAmount` (note the typo) that reads back as the default forever
 * while the admin stares at a saved form. Each of those is silent — nothing throws,
 * the row is written, and the rule quietly does something else.
 *
 * So the registry is the allow-list AND the validator AND the source of the labels
 * the admin UI renders. A key absent here cannot be written through the API at all.
 *
 * THE OTHER HALF is `validateSettingsPatch`, which checks the rules that span more
 * than one key. `minAmount <= maxAmount` cannot be expressed on either key alone,
 * and it has to be checked against the MERGED state — current values plus the patch
 * — or an admin raising the minimum in one request and the maximum in the next
 * leaves an unsendable window in between.
 */
import { z } from 'zod';
import {
  ALLOWANCE_DEFAULTS,
  ANTI_TRADING_DEFAULTS,
  CAFE_DEFAULTS,
  CELEBRATION_DEFAULTS,
  PAYOUT_DEFAULTS,
  RECOGNITION_RULES,
} from '@kudora/shared';

/** Groups the admin UI renders as sections, in this order. */
export const SETTING_GROUPS = [
  'allowance',
  'recognition',
  'antiTrading',
  'celebration',
  'cafe',
  'payout',
  'moderation',
] as const;
export type SettingGroup = (typeof SETTING_GROUPS)[number];

/**
 * How the admin UI should render the control, and what unit to print beside it.
 * Purely presentational — validation is `schema`, never this.
 */
export type SettingKind = 'int' | 'boolean' | 'ratio' | 'json';

export interface SettingDefinition {
  readonly key: string;
  readonly group: SettingGroup;
  readonly kind: SettingKind;
  readonly schema: z.ZodType;
  /** Used when the row is missing entirely — a fresh database, or a key added by a
   *  migration that has not been seeded yet. */
  readonly fallback: unknown;
  readonly label: { readonly en: string; readonly fa: string };
  /** Says what changing it actually does, in the admin's language. */
  readonly help: { readonly en: string; readonly fa: string };
  readonly unit?: 'kudos' | 'minutes' | 'characters' | 'count' | 'characters-count';
  /**
   * True when changing this key changes how coins are created, moved or capped.
   * The UI marks these and the audit trail is read for them first during an
   * investigation.
   */
  readonly affectsMoney: boolean;
}

const int = (min: number, max: number): z.ZodType =>
  z.number().int('Whole numbers only').min(min).max(max);

const bool = z.boolean() as z.ZodType;

/**
 * Milestone overrides for anniversaries: `{ "5": 1000, "10": 2500 }`.
 *
 * Keys are years of service as decimal strings — the JSON object form is what an
 * admin actually edits, and a non-numeric key would sit in the table forever never
 * matching anybody.
 */
const yearTable = z
  .record(
    z.string().regex(/^\d{1,2}$/, 'Keys are years of service, like "5"'),
    z.number().int().min(0).max(1_000_000),
  )
  .refine((t) => Object.keys(t).length <= 50, {
    message: 'At most 50 milestone entries',
  }) as z.ZodType;

/**
 * A list of words or emoji an admin has forbidden.
 *
 * Bounded at 500 entries of 60 characters. Neither limit is arbitrary: the list
 * is checked against every message as somebody types, so an unbounded one is a
 * way to make the compose box slow for the whole company, and a 200-character
 * "word" is a paragraph somebody pasted by accident.
 */
const stringList = z.array(z.string().trim().min(1).max(60)).max(500) as z.ZodType;

export const SETTING_DEFINITIONS: readonly SettingDefinition[] = [
  // ── allowance ─────────────────────────────────────────────────────────────
  {
    key: 'allowance.monthlyAmount',
    group: 'allowance',
    kind: 'int',
    unit: 'kudos',
    affectsMoney: true,
    schema: int(0, 100_000),
    fallback: ALLOWANCE_DEFAULTS.monthlyAmount,
    label: { en: 'Monthly giving allowance', fa: 'سقف ماهانهٔ اهدا' },
    help: {
      en: 'The company default. Department, role and per-person tiers override it. Takes effect for the next monthly grant, not retroactively.',
      fa: 'مقدار پیش‌فرض شرکت. تنظیمات دپارتمان، نقش و کاربر بر آن اولویت دارند. از گرنت ماه بعد اعمال می‌شود، نه گذشته‌نگر.',
    },
  },
  {
    key: 'allowance.rollover',
    group: 'allowance',
    kind: 'boolean',
    affectsMoney: true,
    schema: bool,
    fallback: ALLOWANCE_DEFAULTS.rollover,
    label: { en: 'Unspent allowance rolls over', fa: 'انتقال سقف مصرف‌نشده' },
    help: {
      en: 'Off means an unspent giving allowance expires at the end of the month, which is what keeps recognition timely.',
      fa: 'خاموش یعنی سقف اهدای مصرف‌نشده در پایان ماه منقضی می‌شود؛ همین باعث می‌شود قدردانی به‌موقع انجام شود.',
    },
  },

  // ── recognition ───────────────────────────────────────────────────────────
  {
    key: 'recognition.minAmount',
    group: 'recognition',
    kind: 'int',
    unit: 'kudos',
    affectsMoney: true,
    schema: int(1, 10_000),
    fallback: RECOGNITION_RULES.minAmount,
    label: { en: 'Smallest send', fa: 'کمترین مقدار ارسال' },
    help: {
      en: 'Must not exceed the largest send.',
      fa: 'نباید از بیشترین مقدار ارسال بزرگ‌تر باشد.',
    },
  },
  {
    key: 'recognition.maxAmount',
    group: 'recognition',
    kind: 'int',
    unit: 'kudos',
    affectsMoney: true,
    schema: int(1, 10_000),
    fallback: RECOGNITION_RULES.maxAmount,
    label: { en: 'Largest send', fa: 'بیشترین مقدار ارسال' },
    help: {
      en: 'Per recipient, per recognition. A multi-recipient send is charged this much for each person.',
      fa: 'به ازای هر گیرنده در هر قدردانی. ارسال چندنفره برای هر نفر جداگانه محاسبه می‌شود.',
    },
  },
  {
    key: 'recognition.messageMinLength',
    group: 'recognition',
    kind: 'int',
    unit: 'characters',
    affectsMoney: false,
    schema: int(1, 500),
    fallback: RECOGNITION_RULES.messageMinLength,
    label: { en: 'Shortest message', fa: 'کوتاه‌ترین پیام' },
    help: {
      en: 'A message is always required — this only sets how long it must be. Measured after trimming, so spaces do not count.',
      fa: 'پیام همیشه الزامی است؛ این فقط طول لازم را تعیین می‌کند. پس از حذف فاصله‌های ابتدا و انتها سنجیده می‌شود.',
    },
  },
  {
    key: 'recognition.messageMaxLength',
    group: 'recognition',
    kind: 'int',
    unit: 'characters',
    affectsMoney: false,
    schema: int(10, 5_000),
    fallback: RECOGNITION_RULES.messageMaxLength,
    label: { en: 'Longest message', fa: 'بلندترین پیام' },
    help: {
      en: 'Must not be below the shortest message.',
      fa: 'نباید کمتر از کوتاه‌ترین پیام باشد.',
    },
  },
  {
    key: 'recognition.maxTags',
    group: 'recognition',
    kind: 'int',
    unit: 'count',
    affectsMoney: false,
    schema: int(1, 10),
    fallback: RECOGNITION_RULES.maxTags,
    label: { en: 'Labels per recognition', fa: 'تعداد برچسب در هر قدردانی' },
    help: {
      en: 'At least one label is always required. Raising this lets a sender stack more multipliers on one send.',
      fa: 'حداقل یک برچسب همیشه الزامی است. افزایش این عدد اجازه می‌دهد فرستنده ضریب‌های بیشتری را روی یک ارسال جمع کند.',
    },
  },
  {
    key: 'recognition.maxPerDay',
    group: 'recognition',
    kind: 'int',
    unit: 'count',
    affectsMoney: false,
    schema: int(1, 200),
    fallback: RECOGNITION_RULES.maxPerDay,
    label: { en: 'Sends per person per day', fa: 'تعداد ارسال هر نفر در روز' },
    help: {
      en: 'A rate limit, not a budget. It counts recognitions, and a multi-recipient send counts once per recipient.',
      fa: 'یک محدودیت نرخ است، نه بودجه. تعداد قدردانی‌ها را می‌شمارد و ارسال چندنفره به ازای هر گیرنده یک بار شمرده می‌شود.',
    },
  },
  {
    key: 'recognition.maxPerRecipientPerMonth',
    group: 'recognition',
    kind: 'int',
    unit: 'count',
    affectsMoney: false,
    schema: int(1, 100),
    fallback: RECOGNITION_RULES.maxPerRecipientPerMonth,
    label: { en: 'Sends to the same person per month', fa: 'ارسال به یک نفر در ماه' },
    help: {
      en: 'Anti-collusion. Independent of the per-pair spendable cap below: this limits how OFTEN, that limits how MUCH.',
      fa: 'ضد تبانی. مستقل از سقف قابل‌خرج هر جفت در پایین است: این «چند بار» را محدود می‌کند و آن «چه مقدار» را.',
    },
  },

  // ── anti-trading ──────────────────────────────────────────────────────────
  {
    key: 'antiTrading.enabled',
    group: 'antiTrading',
    kind: 'boolean',
    affectsMoney: true,
    schema: bool,
    fallback: ANTI_TRADING_DEFAULTS.enabled,
    label: { en: 'Enforce the per-pair cap', fa: 'اعمال سقف هر جفت' },
    help: {
      en: 'Off means every Kudo received is spendable, however it was obtained. Turn this off only to investigate; it is the main defence against two people trading coins back and forth.',
      fa: 'خاموش یعنی هر کودوی دریافتی قابل خرج است، فارغ از نحوهٔ دریافت. فقط برای بررسی خاموش کنید؛ این اصلی‌ترین دفاع در برابر ردوبدل کردن سکه میان دو نفر است.',
    },
  },
  {
    key: 'antiTrading.pairSpendableCapPerSeason',
    group: 'antiTrading',
    kind: 'int',
    unit: 'kudos',
    affectsMoney: true,
    schema: int(0, 100_000),
    fallback: ANTI_TRADING_DEFAULTS.pairSpendableCapPerSeason,
    label: { en: 'Spendable per colleague per season', fa: 'سقف قابل‌خرج از هر همکار در فصل' },
    help: {
      en: 'Beyond this, Kudos from the same colleague still arrive and still show on the wall, but are clawed back as non-spendable. Counted per SEASON, so it only applies while a season is active — with none, nothing is capped. 0 disables the cap. Applies from the next send — past recognitions are not re-scored.',
      fa: 'فراتر از این مقدار، کودوهای همان همکار همچنان می‌رسند و روی دیوار دیده می‌شوند اما به‌صورت غیرقابل‌خرج بازپس گرفته می‌شوند. در هر فصل حساب می‌شود، پس فقط وقتی فصلی فعال است اعمال می‌شود — بدون فصل، سقفی در کار نیست. مقدار ۰ سقف را غیرفعال می‌کند. از ارسال بعدی اعمال می‌شود و قدردانی‌های گذشته بازمحاسبه نمی‌شوند.',
    },
  },
  {
    key: 'antiTrading.reciprocityReviewScore',
    group: 'antiTrading',
    kind: 'ratio',
    affectsMoney: false,
    schema: z.number().min(0).max(1),
    fallback: ANTI_TRADING_DEFAULTS.reciprocityReviewScore,
    label: { en: 'Reciprocity review threshold', fa: 'آستانهٔ بررسی رفت‌وبرگشت' },
    help: {
      en: 'Between 0 and 1. How balanced a two-way exchange has to be before it is flagged for a human to look at. Flagging only; nothing is blocked.',
      fa: 'بین ۰ و ۱. میزان تعادل یک تبادل دوطرفه پیش از آنکه برای بررسی انسانی علامت بخورد. فقط علامت‌گذاری است و چیزی مسدود نمی‌شود.',
    },
  },
  {
    key: 'antiTrading.reciprocityMinExchanges',
    group: 'antiTrading',
    kind: 'int',
    unit: 'count',
    affectsMoney: false,
    schema: int(1, 100),
    fallback: ANTI_TRADING_DEFAULTS.reciprocityMinExchanges,
    label: { en: 'Minimum exchanges before flagging', fa: 'حداقل تبادل پیش از علامت‌گذاری' },
    help: {
      en: 'Two people who thanked each other once are not a ring. This is the volume below which reciprocity means nothing.',
      fa: 'دو نفر که یک بار از هم تشکر کرده‌اند شبکهٔ تبانی نیستند. زیر این حجم، رفت‌وبرگشت معنایی ندارد.',
    },
  },

  // ── celebrations ──────────────────────────────────────────────────────────
  {
    key: 'celebration.enabled',
    group: 'celebration',
    kind: 'boolean',
    affectsMoney: true,
    schema: bool,
    fallback: CELEBRATION_DEFAULTS.enabled,
    label: { en: 'Birthday and anniversary grants', fa: 'گرنت تولد و سالگرد' },
    help: {
      en: 'Off stops both the announcement and the payment. Already-paid grants are never reversed by turning this off.',
      fa: 'خاموش، هم اعلام و هم پرداخت را متوقف می‌کند. گرنت‌های پرداخت‌شده با خاموش کردن این گزینه برگردانده نمی‌شوند.',
    },
  },
  {
    key: 'celebration.birthdayGrantAmount',
    group: 'celebration',
    kind: 'int',
    unit: 'kudos',
    affectsMoney: true,
    schema: int(0, 100_000),
    fallback: CELEBRATION_DEFAULTS.birthdayGrantAmount,
    label: { en: 'Birthday gift', fa: 'هدیهٔ تولد' },
    help: {
      en: 'Company-funded, credited to the earned balance so it can be spent. 0 announces the birthday without paying for it.',
      fa: 'از بودجهٔ شرکت و به موجودی کسب‌شده واریز می‌شود تا قابل خرج باشد. مقدار ۰ تولد را اعلام می‌کند بدون پرداخت.',
    },
  },
  {
    key: 'celebration.anniversaryBaseAmount',
    group: 'celebration',
    kind: 'int',
    unit: 'kudos',
    affectsMoney: true,
    schema: int(0, 100_000),
    fallback: CELEBRATION_DEFAULTS.anniversaryBaseAmount,
    label: { en: 'Anniversary base', fa: 'پایهٔ سالگرد' },
    help: {
      en: 'Paid as base + per-year × years of service, unless the milestone table below names that year.',
      fa: 'به‌صورت پایه + سالانه × سنوات پرداخت می‌شود، مگر آنکه جدول نقاط عطف آن سال را مشخص کرده باشد.',
    },
  },
  {
    key: 'celebration.anniversaryPerYearAmount',
    group: 'celebration',
    kind: 'int',
    unit: 'kudos',
    affectsMoney: true,
    schema: int(0, 100_000),
    fallback: CELEBRATION_DEFAULTS.anniversaryPerYearAmount,
    label: { en: 'Anniversary per year of service', fa: 'سالگرد به ازای هر سال سابقه' },
    help: {
      en: 'Multiplied by completed years. At 25, a fifth anniversary pays base + 125.',
      fa: 'در سال‌های کامل‌شده ضرب می‌شود. با ۲۵، سالگرد پنجم برابر پایه + ۱۲۵ پرداخت می‌شود.',
    },
  },
  {
    key: 'celebration.anniversaryYearTable',
    group: 'celebration',
    kind: 'json',
    affectsMoney: true,
    schema: yearTable,
    fallback: CELEBRATION_DEFAULTS.anniversaryYearTable,
    label: { en: 'Milestone anniversaries', fa: 'سالگردهای شاخص' },
    help: {
      en: 'Years that pay a fixed amount instead of the formula, like {"5": 1000, "10": 2500}. An entry wins outright.',
      fa: 'سال‌هایی که به جای فرمول مبلغ ثابت می‌پردازند، مانند {"5": 1000, "10": 2500}. هر ورودی کاملاً بر فرمول اولویت دارد.',
    },
  },

  // ── café ──────────────────────────────────────────────────────────────────
  {
    key: 'cafe.voucherTtlMinutes',
    group: 'cafe',
    kind: 'int',
    unit: 'minutes',
    affectsMoney: false,
    schema: int(1, 1_440),
    fallback: CAFE_DEFAULTS.voucherTtlMinutes,
    label: { en: 'Voucher lifetime', fa: 'اعتبار کد تحویل' },
    help: {
      en: 'How long a café code stays valid at the counter. Deliberately short — an expired code refunds automatically. Existing codes keep the lifetime they were issued with.',
      fa: 'مدت اعتبار کد کافه در باجه. عمداً کوتاه است — کد منقضی به‌صورت خودکار بازپرداخت می‌شود. کدهای صادرشده اعتبار زمان صدور خود را نگه می‌دارند.',
    },
  },
  {
    key: 'cafe.voucherCodeLength',
    group: 'cafe',
    kind: 'int',
    unit: 'characters',
    affectsMoney: false,
    schema: int(6, 32),
    fallback: CAFE_DEFAULTS.voucherCodeLength,
    label: { en: 'Voucher code length', fa: 'طول کد تحویل' },
    help: {
      en: 'Read aloud at a counter, so shorter is kinder — but every character removed makes a guess that much easier. Only affects codes issued from now on.',
      fa: 'در باجه با صدای بلند خوانده می‌شود، پس کوتاه‌تر بهتر است — اما هر کاراکتر کمتر، حدس زدن را آسان‌تر می‌کند. فقط روی کدهای صادرشده از این پس اثر دارد.',
    },
  },
  // ── moderation ────────────────────────────────────────────────────────────
  {
    key: 'moderation.forbiddenWords',
    group: 'moderation',
    kind: 'json',
    affectsMoney: false,
    schema: stringList,
    fallback: [],
    label: { en: 'Forbidden words', fa: 'واژه‌های ممنوع' },
    help: {
      en: 'Whole words, matched case-insensitively in a recognition message. Empty means nothing is checked. This catches the accidental case; it is not a defence against anyone determined.',
      fa: 'واژه‌های کامل، بدون حساسیت به بزرگی و کوچکی حروف، در متن قدردانی بررسی می‌شوند. خالی یعنی هیچ بررسی‌ای انجام نمی‌شود. این فقط جلوی حالت سهوی را می‌گیرد و سدی در برابر کسی که عمداً بخواهد دور بزند نیست.',
    },
  },
  {
    key: 'moderation.playfulPersian',
    group: 'moderation',
    kind: 'boolean',
    affectsMoney: false,
    schema: bool,
    fallback: false,
    label: { en: 'Playful Persian tone', fa: 'لحن خودمانی فارسی' },
    help: {
      en: 'Switches the Persian interface into a lighter, informal voice. Greetings and empty states only — rules, warnings and privacy promises are never rewritten. English is unaffected.',
      fa: 'رابط فارسی را به لحنی سبک‌تر و خودمانی تغییر می‌دهد. فقط خوشامدها و حالت‌های خالی؛ قواعد، هشدارها و تعهدهای محرمانگی هرگز بازنویسی نمی‌شوند. انگلیسی دست‌نخورده می‌ماند.',
    },
  },
  {
    /**
     * The KEY keeps the codename; the interface calls this "emoji throw mode".
     * The two differ on purpose — renaming a Setting key is a data migration
     * for a word nobody sees, and the name also runs through the web types,
     * both clients and a translation namespace. Do not "fix" the mismatch.
     */
    key: 'moderation.servatjooEnabled',
    group: 'moderation',
    kind: 'boolean',
    affectsMoney: false,
    schema: bool,
    fallback: false,
    label: { en: 'Servatjoo mode', fa: 'مود ثروتجو' },
    help: {
      en: 'Lets colleagues throw an emoji at each other from a profile. It rains on the recipient\u2019s wall the next time they open it, once.',
      fa: 'به همکارها اجازه می‌دهد از نمایهٔ یکدیگر ایموجی پرتاب کنند. دفعهٔ بعد که گیرنده دیوارش را باز کند، یک‌بار می‌بارد.',
    },
  },
  {
    key: 'moderation.forbiddenEmojis',
    group: 'moderation',
    kind: 'json',
    affectsMoney: false,
    schema: stringList,
    fallback: [],
    label: { en: 'Forbidden emoji', fa: 'ایموجی‌های ممنوع' },
    help: {
      en: 'Removed from the palette rather than offered and refused. Only meaningful while Servatjoo mode is on.',
      fa: 'از پالت حذف می‌شوند، نه اینکه نشان داده و بعد رد شوند. فقط وقتی مود ثروتجو روشن است معنا دارد.',
    },
  },

  // ── supplier settlement ───────────────────────────────────────────────────
  {
    key: 'payout.enabled',
    group: 'payout',
    kind: 'boolean',
    affectsMoney: true,
    schema: z.boolean(),
    fallback: PAYOUT_DEFAULTS.enabled,
    label: { en: 'Supplier payouts', fa: 'تسویهٔ تأمین‌کننده' },
    help: {
      en: 'Lets a supplier convert the Kudos its counter has earned into money. Set the rate below before switching this on — a café should never submit a request against a number nobody chose.',
      fa: 'به تأمین‌کننده اجازه می‌دهد کودوهای به‌دست‌آمده در باجه را به پول تبدیل کند. پیش از روشن‌کردن، نرخ زیر را تعیین کنید — کافه نباید بر مبنای عددی که کسی انتخاب نکرده درخواست بدهد.',
    },
  },
  {
    key: 'payout.tomanPerKudo',
    group: 'payout',
    kind: 'int',
    affectsMoney: true,
    schema: int(0, 10_000_000),
    fallback: PAYOUT_DEFAULTS.tomanPerKudo,
    label: { en: 'Toman per Kudo', fa: 'تومان به ازای هر کودو' },
    help: {
      en: 'What one Kudo is worth when a supplier settles. Requests already in the queue keep the rate they were made at — changing this never re-prices them.',
      fa: 'ارزش هر کودو هنگام تسویهٔ تأمین‌کننده. درخواست‌هایی که در صف هستند نرخ زمان ثبت خود را نگه می‌دارند و این تغییر روی آن‌ها اثر ندارد.',
    },
  },
  {
    key: 'payout.minimumCoins',
    group: 'payout',
    kind: 'int',
    unit: 'kudos',
    affectsMoney: true,
    schema: int(1, 1_000_000),
    fallback: PAYOUT_DEFAULTS.minimumCoins,
    label: { en: 'Minimum payout', fa: 'حداقل مبلغ تسویه' },
    help: {
      en: 'The smallest request a supplier may submit. Below this a transfer costs more in bank fees and admin time than it moves.',
      fa: 'کوچک‌ترین درخواستی که تأمین‌کننده می‌تواند ثبت کند. کمتر از این، هزینهٔ کارمزد و وقت اداری از خودِ مبلغ بیشتر می‌شود.',
    },
  },
] as const;

const BY_KEY = new Map(SETTING_DEFINITIONS.map((d) => [d.key, d]));

export const settingDefinition = (key: string): SettingDefinition | undefined => BY_KEY.get(key);

export const isEditableSetting = (key: string): boolean => BY_KEY.has(key);

/** Every key the API will accept a write for. Used by the seed and by tests. */
export const EDITABLE_SETTING_KEYS: readonly string[] = SETTING_DEFINITIONS.map((d) => d.key);

export interface SettingIssue {
  readonly key: string;
  readonly message: string;
}

/**
 * Validates a proposed patch against the registry and against the settings it would
 * leave behind.
 *
 * `current` is the full current state; `patch` is what the admin changed. Cross-key
 * rules are checked on the MERGE of the two, which is the state that would actually
 * exist — checking the patch alone would let an admin raise the minimum above the
 * existing maximum simply by not touching the maximum in that request.
 */
export function validateSettingsPatch(
  current: ReadonlyMap<string, unknown>,
  patch: Readonly<Record<string, unknown>>,
): SettingIssue[] {
  const issues: SettingIssue[] = [];
  const parsed = new Map<string, unknown>();

  for (const [key, value] of Object.entries(patch)) {
    const definition = BY_KEY.get(key);
    if (definition === undefined) {
      issues.push({ key, message: 'Not an editable setting' });
      continue;
    }
    const result = definition.schema.safeParse(value);
    if (!result.success) {
      issues.push({ key, message: result.error.issues[0]?.message ?? 'Invalid value' });
      continue;
    }
    parsed.set(key, result.data);
  }

  // Only worth checking the cross-key rules if every individual value survived;
  // otherwise the messages compound and the admin sees a wall of consequences
  // rather than the one thing they typed wrong.
  if (issues.length > 0) return issues;

  const effective = (key: string): unknown => {
    if (parsed.has(key)) return parsed.get(key);
    if (current.has(key)) return current.get(key);
    return BY_KEY.get(key)?.fallback;
  };

  const pairs: { low: string; high: string; message: string }[] = [
    {
      low: 'recognition.minAmount',
      high: 'recognition.maxAmount',
      message: 'The smallest send cannot exceed the largest send',
    },
    {
      low: 'recognition.messageMinLength',
      high: 'recognition.messageMaxLength',
      message: 'The shortest message cannot exceed the longest message',
    },
  ];

  for (const { low, high, message } of pairs) {
    const lowValue = effective(low);
    const highValue = effective(high);
    if (typeof lowValue === 'number' && typeof highValue === 'number' && lowValue > highValue) {
      // Reported against whichever key the admin actually touched, so the error
      // lands on the field they are looking at.
      issues.push({ key: parsed.has(low) ? low : high, message });
    }
  }

  return issues;
}

/** The values that survived validation, ready to write. Call only when there are no issues. */
export function parseSettingsPatch(patch: Readonly<Record<string, unknown>>): Map<string, unknown> {
  const out = new Map<string, unknown>();
  for (const [key, value] of Object.entries(patch)) {
    const definition = BY_KEY.get(key);
    if (definition === undefined) continue;
    const result = definition.schema.safeParse(value);
    if (result.success) out.set(key, result.data);
  }
  return out;
}
