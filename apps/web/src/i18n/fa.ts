import type { Resources } from './en';

/**
 * Persian resources.
 *
 * `fa` is the PRIMARY display locale for this deployment, not a translation
 * layer over an English product, so these strings are written as Persian first
 * — idiomatic, with ZWNJ (‌) where Persian orthography needs it, and with the
 * half-space compounds spelled correctly ("جست‌وجو", not "جستجو").
 *
 * Typed as `Resources`, so an untranslated key cannot ship.
 */
export const fa: Resources = {
  app: {
    name: 'کودورا',
    tagline: 'قدردانی همکاران از یکدیگر',
  },

  common: {
    loading: 'در حال بارگذاری',
    retry: 'دوباره تلاش کن',
    close: 'بستن',
    cancel: 'انصراف',
    dismiss: 'باشه',
    save: 'ذخیره',
    search: 'جست‌وجو',
    skipToContent: 'پرش به محتوا',
    you: 'شما',
    and: 'و',
    more: 'بیشتر',
  },

  nav: {
    wall: 'دیوار قدردانی',
    leaderboard: 'جدول برترین‌ها',
    rewards: 'فروشگاه جوایز',
    explorer: 'کاوش قدردانی‌ها',
    profile: 'نمایه',
  },

  header: {
    give: 'قدردانی کنید',
    giveShort: 'قدردانی',
    commandHint: 'جست‌وجو',
    notifications: 'اعلان‌ها',
    notificationsUnread: '{{count, number}} خوانده‌نشده',
    notificationsEmpty: 'چیز تازه‌ای نیست. اشکالی ندارد.',
    theme: 'پوسته',
    themeLight: 'روشن',
    themeDark: 'تیره',
    themeSystem: 'سیستم',
    language: 'زبان',
    account: 'حساب کاربری',
  },

  wallet: {
    giving: 'برای بخشیدن',
    earned: 'کسب‌شده',
    available: '{{amount}} در دسترس',
    spendable: '{{amount}} قابل خرج',
    daysLeft_one: '{{count, number}} روز مانده',
    daysLeft_other: '{{count, number}} روز مانده',
    expiresNote: 'سهمیه‌ی خرج‌نشده در پایان دوره از بین می‌رود و به ماه بعد منتقل نمی‌شود.',
    earnedNote: 'کودوهای کسب‌شده هرگز منقضی نمی‌شوند؛ آن‌ها را در فروشگاه جوایز خرج کنید.',
  },

  coins: {
    remaining_one: '{{count, number}} سکه مانده',
    remaining_other: '{{count, number}} سکه مانده',
    held_one: '{{count, number}} سکه برداشته‌اید',
    held_other: '{{count, number}} سکه برداشته‌اید',
    given_one: '{{count, number}} سکه بخشیده‌اید',
    given_other: '{{count, number}} سکه بخشیده‌اید',
    denomination: 'هر سکه {{amount}}',
    valueText: '{{remaining}} سکه از {{total}} سکه مانده — {{amount}}',
    heldGap: 'برداشته‌شده',
    remainderLabel: 'هنوز مال شماست',
    overdraft: 'فقط {{amount}} در دسترس دارید',
    periodRing: '{{days}} تا پایان این دوره',
  },

  feed: {
    title: 'دیوار قدردانی',
    tabFeed: 'فهرست',
    tabMosaic: 'موزاییک',
    filters: 'فیلترها',
    filterCompany: 'کل شرکت',
    filterMyTeam: 'تیم من',
    filterDepartment: 'دپارتمان',
    filterMentions: 'اشاره به من',
    tags: 'برچسب‌ها',
    gaveTo: '{{sender}} از {{receiver}} قدردانی کرد',
    edited: 'ویرایش‌شده',
    private: 'خصوصی',
    comments_one: '{{count, number}} دیدگاه',
    comments_other: '{{count, number}} دیدگاه',
    addReaction: 'واکنش',
    newItems_one: '{{count, number}} قدردانی تازه',
    newItems_other: '{{count, number}} قدردانی تازه',
    emptyTitle: 'هنوز کسی تشکر نکرده است',
    emptyBody:
      'شما {{amount}} برای بخشیدن دارید و در پایان دوره از بین می‌رود. این هفته کسی گرهی از کارتان باز کرده — همان را بنویسید.',
    emptyAction: 'اولین قدردانی را بفرستید',
    emptyFilteredTitle: 'چیزی با این فیلترها پیدا نشد',
    emptyFilteredBody: 'فیلتر را بازتر کنید، یا اولین نفری باشید که در این گروه قدردانی می‌کند.',
    emptyFilteredAction: 'پاک کردن فیلترها',
    loadMore: 'بیشتر',
    endOfFeed: 'فعلاً همین بود.',
  },

  composer: {
    title: 'قدردانی کنید',
    to: 'به',
    searchPeople: 'نام همکار را بنویسید…',
    recent: 'اخیر',
    noPeopleFound: 'کسی با این نام پیدا نشد',
    remove: 'حذف {{name}}',
    amount: 'مقدار',
    perPerson: 'برای هر نفر',
    multi: '×{{count, number}} نفر = {{total}}',
    balanceAfter: '{{before}} ← {{after}}',
    tags: 'برچسب‌ها',
    tagsHint: 'بین ۱ تا {{max, number}} برچسب',
    message: 'پیام',
    messagePlaceholder: 'دقیقاً چه کاری کرد؟',
    messageCounter: '{{used, number}}/{{max, number}}',
    preview: 'پیش‌نمایش',
    previewHint: 'دقیقاً به همین شکل روی دیوار دیده می‌شود.',
    send: 'ارسال قدردانی',
    sending: 'در حال ارسال…',
    errNoRecipient: 'دست‌کم یک نفر را انتخاب کنید',
    errNoMessage: 'قدردانی بدون پیام، قدردانی نیست',
    errShortMessage: 'دست‌کم {{count, number}} نویسه',
    errNoTag: 'دست‌کم یک برچسب انتخاب کنید',
    errAmount: 'بین {{min, number}} و {{max, number}}',
    errNotEnough: 'فقط {{amount}} برای بخشیدن مانده است',
    errSelf: 'نمی‌توانید از خودتان قدردانی کنید',
    sent_one: 'برای {{names}} فرستاده شد',
    sent_other: 'برای {{names}} فرستاده شد',
    capNote:
      'در هر فصل فقط {{amount}} نخستِ دریافتی از هر همکار قابل خرج می‌شود؛ بیشتر از آن همچنان قدردانی است، اما چیزی نمی‌خرد.',
  },

  profile: {
    title: 'نمایه',
    joined: 'از {{date}} همراه ما',
    walletHeading: 'کیف‌ها',
    historyHeading: 'تاریخچه',
    badgesHeading: 'نشان‌ها',
    tagsHeading: 'برای چه چیزهایی قدردانی شده',
    noBadges: 'هنوز نشانی ندارید',
    receivedFrom: 'از {{count, number}} همکار',
  },

  leaderboard: {
    title: 'جدول برترین‌ها',
    mostAppreciated: 'بیشترین قدردانی‌شده',
    mostGenerous: 'بخشنده‌ترین',
    rising: 'رو به رشد',
    thisSeason: 'این فصل',
    scopeCompany: 'کل شرکت',
    yourRow: 'جایگاه شما',
    rank: 'رتبه',
    person: 'نفر',
    tagMix: 'برچسب‌ها',
    earned: 'کسب‌شده',
    change: 'تغییر',
  },

  rewards: {
    title: 'فروشگاه جوایز',
    affordableNow: 'همین حالا در توان شما',
    cost: '{{amount}}',
    outOfStock: 'ناموجود',
    dailyLimit: 'روزی {{count, number}} عدد',
    buy: 'خرید',
    vendors: 'تأمین‌کنندگان',
    allVendors: 'همه',
    cafe: 'کافه',
    voucherNote: 'کد را در پیشخوان نشان دهید. تا {{minutes, number}} دقیقه معتبر است.',
  },

  explorer: {
    title: 'کاوش قدردانی‌ها',
    table: 'جدول',
    timeline: 'خط زمان',
    graph: 'گراف',
    exportCsv: 'خروجی CSV',
  },

  nudges: {
    title: 'یادآوری‌ها',
    youHave: '{{amount}} دارید و {{days}}',
    give: 'کمی از آن را ببخشید',
  },

  errors: {
    boundaryTitle: 'این صفحه به مشکل خورد',
    boundaryBody:
      'بقیه‌ی کودورا سالم است. معمولاً بارگذاری دوباره‌ی همین صفحه مشکل را حل می‌کند؛ اگر تکرار شد، جزئیات زیر به ما کمک می‌کند پیدایش کنیم.',
    boundaryReload: 'بارگذاری دوباره',
    boundaryHome: 'بازگشت به دیوار',
    boundaryDetails: 'جزئیات فنی',
    notFoundTitle: 'چنین صفحه‌ای وجود ندارد',
    notFoundBody: 'ممکن است پیوند قدیمی باشد یا آن قدردانی حذف شده باشد.',
    loadFailed: 'بارگذاری نشد',
    loadFailedBody: 'ارتباط قطع شد یا سرور شلوغ است.',
  },

  celebrations: {
    title: 'مناسبت‌ها',
    today: 'امروز',
    soon: 'به‌زودی',
    nobodyToday: 'امروز کسی نیست.',
    noneAtAll: 'در دو هفتهٔ آینده مناسبتی نیست.',
    birthdayToday: 'امروز تولدشان است',
    birthdayOn: 'تولد در {{when}}',
    anniversaryToday_one: 'امروز {{count, number}} سال',
    anniversaryToday_other: 'امروز {{count, number}} سال',
    anniversaryOn_one: '{{count, number}} سال در {{when}}',
    anniversaryOn_other: '{{count, number}} سال در {{when}}',
    thank: 'برای {{name}} چیزی بنویسید',
  },

  admin: {
    title: 'تنظیمات',
    subtitle: 'قوانین سراسری شرکت. تغییرات از این پس اعمال می‌شوند و گذشته‌نگر نیستند.',
    forbidden: 'به این صفحه دسترسی ندارید',
    forbiddenBody: 'تنظیمات شرکت تنها در اختیار مدیران است.',

    tabVendors: 'تأمین‌کنندگان',
    vendorsIntro:
      'کافهٔ شرکت اینجا یک تأمین‌کننده است، نه استثنایی در کد. پیشخوان دیگر یا تأمین‌کنندهٔ بیرونی اضافه کنید تا فروشگاه فیلتر تازه‌ای بگیرد.',
    vendorSupplies_one: '{{count, number}} جایزه',
    vendorSupplies_other: '{{count, number}} جایزه',
    vendorTemplate: 'جوایز تازه به‌صورت {{type}} ساخته می‌شوند',
    vendorRetired: 'بازنشسته',
    vendorRetire: 'بازنشستگی',
    vendorDelete: 'حذف',
    vendorReactivate: 'بازگرداندن',
    vendorRetiredToast: 'بازنشسته شد. جوایزش تأمین‌کنندهٔ خود را حفظ می‌کنند.',
    vendorDeleted: 'حذف شد. هرگز چیزی تأمین نکرده بود.',
    vendorRetireHelp:
      'تأمین‌کننده‌ای که جایزه دارد بازنشسته می‌شود، نه حذف — حذف آن در تاریخچهٔ بازخرید حفره ایجاد می‌کند. آنکه هرگز چیزی تأمین نکرده، کاملاً حذف می‌شود.',
    tabSettings: 'قوانین',
    tabAllowance: 'سقف اهدا',
    tabLabels: 'برچسب‌ها',

    groupAllowance: 'سقف اهدا',
    groupRecognition: 'قدردانی',
    groupAntiTrading: 'جلوگیری از ردوبدل',
    groupCelebration: 'مناسبت‌ها',
    groupCafe: 'کافه',

    usingDefault: 'مقدار پیش‌فرض',
    affectsMoney: 'روی موجودی اثر دارد',
    unsavedChanges: '{{count, number}} تغییر ذخیره‌نشده',
    saveGroup: 'ذخیرهٔ تغییرات',
    saved: 'ذخیره شد',
    discard: 'انصراف',
    saveFailed: 'چیزی ذخیره نشد',
    lastChanged: 'تغییر در {{when}}',

    unitKudos: 'کودو',
    unitMinutes: 'دقیقه',
    unitCharacters: 'کاراکتر',
    unitCount: 'برای هر نفر',

    companyDefault: 'پیش‌فرض شرکت',
    tierUser: 'تعیین‌شده برای این فرد',
    tierRoleAndDepartment: 'قانون نقش و دپارتمان',
    tierRole: 'قانون نقش',
    tierDepartment: 'قانون دپارتمان',
    tierDefault: 'پیش‌فرض شرکت',
    resolutionOrder: 'نخست فرد، سپس نقش، سپس دپارتمان و در پایان پیش‌فرض شرکت.',

    overrides: 'مبلغ اختصاصی افراد',
    overridesEmpty: 'برای هیچ‌کس مبلغ اختصاصی تعیین نشده است؛ همه از قوانین بالا پیروی می‌کنند.',
    overrideReason: 'دلیل',
    overrideRemove: 'حذف',
    rules: 'قوانین',
    rulesEmpty: 'هنوز قانونی ثبت نشده است؛ همه پیش‌فرض شرکت را می‌گیرند.',
    ruleInactive: 'غیرفعال',

    labelsIntro:
      'ضریب هنگام انتخاب برچسب اعمال می‌شود؛ مقدار پیشنهادی فقط فرم را از پیش پر می‌کند و هرگز اجباری نیست.',
    labelWeight: 'ضریب',
    labelSuggested: 'مقدار پیشنهادی',
    labelUses: '{{count, number}} بار استفاده',
    labelRetire: 'بازنشستگی',
    labelRetired: 'بازنشسته',
    labelRetireHelp:
      'بازنشستگی برچسب را از فرم قدردانی پنهان می‌کند. قدردانی‌هایی که این برچسب را دارند دست‌نخورده می‌مانند.',
    labelActive: 'فعال',
  },

  a11y: {
    coinColumn: 'اعتبار بخشش',
    avatarOf: '{{name}}',
    reactedBy: 'واکنش از {{names}}',
    openComposer: 'باز کردن پنجره‌ی قدردانی',
    mainNavigation: 'ناوبری اصلی',
    feedRegion: 'فهرست قدردانی‌ها',
  },
};
