import type { Resources } from './en';

/**
 * Persian, in a playful register — the tone an administrator can switch on.
 *
 * TWO DESIGN DECISIONS, both deliberate.
 *
 * 1. IT IS A PARTIAL OVERRIDE, not a second full table. i18next merges it over
 *    `fa`, so anything absent here falls through to the normal Persian. A joke
 *    table forced to restate all 423 keys would be 423 strings to keep in sync,
 *    and about 380 of them ("Close", "Save", "Cost") have no funny version —
 *    inventing one would make the app harder to use, not lighter.
 *
 * 2. IT NEVER TOUCHES A STRING THAT CARRIES A RULE OR A CONSEQUENCE. The
 *    anti-trading cap notice, the survey privacy promise, the AFFECTS MONEY
 *    warnings, the forbidden-word message, every error and every failure are
 *    absent from this file on purpose. A person reading "your answer cannot be
 *    traced back to you" has to be able to believe it, and a company that jokes
 *    in the same breath has told them not to. Fun lives in the greetings and the
 *    empty states; the promises stay sober.
 *
 * The register here is the informal second person (تو), which is exactly what
 * the normal table was corrected AWAY from — that contrast is the feature.
 */

/** Only the keys worth a lighter voice. Everything else inherits from `fa`. */
type Playful = {
  [K in keyof Resources]?: Partial<Resources[K]>;
};

export const faPlayful: Playful = {
  brand: {
    tagline: 'قدردانی، ولی با نمک',
  },

  common: {
    loading: 'یه لحظه…',
    loadMore: 'بازم بده',
  },

  wall: {
    subtitle: 'هرچی که همین الان تو شرکت داره حال آدم رو خوب می‌کنه.',
    give: 'یه کودو بترکون',
    emptyTitle: 'اینجا خالیه',
    emptyBody: 'هنوز کسی از کسی تشکر نکرده. تو شروع کن، بقیه یاد می‌گیرن.',
    cheer: 'دمش گرم',
  },

  give: {
    title: 'کودو بده بره',
    subtitle: 'یکی رو انتخاب کن، مبلغش رو بذار، برچسب بزن و بنویس چیکار کرده.',
    hintNoOne: 'اول یکی رو انتخاب کن دیگه.',
    hintNoTag: 'یه برچسب هم بزن، لخت نفرستش.',
    hintReady: 'ردیفه، بفرست بره.',
    sent: 'رفت که رفت 🎉',
    messagePlaceholder: 'چیکار کرد؟ دقیق بنویس — همین جمله‌ست که می‌مونه.',
  },

  rewards: {
    noneTitle: 'هنوز هیچی نخریدی',
    noneBody: 'کودوهای کسب‌شده منقضی نمی‌شن. عجله نکن، ولی خب… حیفه.',
    notEnough: 'پول کم آوردی',
  },

  cafe: {
    subtitle: 'بدون تأیید، بدون کاغذبازی. قهوه‌ای که امضا بخواد قهوه نیست.',
    done: 'نوش جان',
  },

  celebrations: {
    sayIt: 'یه چیزی بگو',
    emptyTitle: 'فعلاً خبری نیست',
    emptyBody: 'تولد و سالگردی تو چند روز آینده نداریم. نفس بکش.',
  },

  leaderboard: {
    mostGenerous: 'دست‌ودل‌بازترین‌ها',
    mostAppreciated: 'محبوب‌ترین‌ها',
  },

  profile: {
    nothingYet: 'اینجا هنوز خالیه.',
  },

  queue: {
    emptyTitle: 'صف خالیه',
    emptyBody: 'هیچ‌کس چیزی نخواسته. یا همه راضی‌ان، یا فروشگاه جذاب نیست.',
  },

  servatjoo: {
    title: 'بزن به {{name}}!',
    hint: 'دفعهٔ بعد که دیوارش رو باز کنه، رو سرش می‌باره.',
    sent: 'پرتاب شد سمت {{name}} 🎯',
  },

  counter: {
    scanning: 'دارم نگاه می‌کنم…',
    next: 'نفر بعد!',
  },
};
