/**
 * English resources.
 *
 * This file defines the SHAPE (`type Resources = typeof en`), and `fa.ts` is
 * typed against it — so a key added here that is not translated is a
 * typecheck failure, not a silently English string in a Persian-first product.
 */
export const en = {
  app: {
    name: 'Kudora',
    tagline: 'Peer recognition for teams',
  },

  common: {
    loading: 'Loading',
    retry: 'Try again',
    close: 'Close',
    cancel: 'Cancel',
    dismiss: 'Dismiss',
    save: 'Save',
    search: 'Search',
    skipToContent: 'Skip to content',
    you: 'You',
    and: 'and',
    more: 'more',
  },

  nav: {
    wall: 'Wall of Gratitude',
    leaderboard: 'Leaderboard',
    rewards: 'Rewards',
    explorer: 'Explorer',
    profile: 'Profile',
  },

  header: {
    give: 'Give Kudos',
    giveShort: 'Give',
    commandHint: 'Search',
    notifications: 'Notifications',
    notificationsUnread: '{{count, number}} unread',
    notificationsEmpty: 'Nothing new. That is allowed.',
    theme: 'Theme',
    themeLight: 'Light',
    themeDark: 'Dark',
    themeSystem: 'System',
    language: 'Language',
    account: 'Account',
  },

  wallet: {
    giving: 'To give',
    earned: 'Earned',
    available: '{{amount}} available',
    spendable: '{{amount}} spendable',
    daysLeft_one: '{{count, number}} day left',
    daysLeft_other: '{{count, number}} days left',
    expiresNote: 'Unspent allowance expires at the end of the period. It does not roll over.',
    earnedNote: 'Earned Kudos never expire. Spend them in the rewards store.',
  },

  coins: {
    /** The whole point of the signature element: a count you can hold in your head. */
    remaining_one: '{{count, number}} coin left',
    remaining_other: '{{count, number}} coins left',
    held_one: '{{count, number}} coin picked up',
    held_other: '{{count, number}} coins picked up',
    given_one: '{{count, number}} coin given',
    given_other: '{{count, number}} coins given',
    denomination: 'Each coin is {{amount}}',
    /** aria-valuetext on the meter. */
    valueText: '{{remaining}} of {{total}} coins left — {{amount}}',
    heldGap: 'Picked up',
    remainderLabel: 'Still yours',
    overdraft: 'Only {{amount}} available',
    periodRing: '{{days}} left in this period',
  },

  feed: {
    title: 'Wall of Gratitude',
    tabFeed: 'Feed',
    tabMosaic: 'Mosaic',
    filters: 'Filters',
    filterCompany: 'Company',
    filterMyTeam: 'My team',
    filterDepartment: 'Department',
    filterMentions: 'Mentions',
    tags: 'Tags',
    gaveTo: '{{sender}} thanked {{receiver}}',
    edited: 'edited',
    private: 'Private',
    comments_one: '{{count, number}} comment',
    comments_other: '{{count, number}} comments',
    addReaction: 'React',
    newItems_one: '{{count, number}} new recognition',
    newItems_other: '{{count, number}} new recognitions',
    emptyTitle: 'Nobody has said thank you yet',
    emptyBody:
      'You have {{amount}} to give and it expires at the end of the period. Someone unblocked something for you this week — say so.',
    emptyAction: 'Give the first Kudos',
    emptyFilteredTitle: 'Nothing matches these filters',
    emptyFilteredBody: 'Widen the filter, or be the first to recognise someone in this group.',
    emptyFilteredAction: 'Clear filters',
    loadMore: 'Load more',
    endOfFeed: 'That is everything for now.',
  },

  composer: {
    title: 'Give Kudos',
    to: 'To',
    searchPeople: 'Search a colleague…',
    recent: 'Recent',
    noPeopleFound: 'Nobody by that name',
    remove: 'Remove {{name}}',
    amount: 'Amount',
    perPerson: 'per person',
    multi: '×{{count, number}} recipients = {{total}}',
    balanceAfter: '{{before}} → {{after}}',
    tags: 'Tags',
    tagsHint: 'Pick 1 to {{max, number}}',
    message: 'Message',
    messagePlaceholder: 'What did they actually do?',
    messageCounter: '{{used, number}}/{{max, number}}',
    preview: 'Preview',
    previewHint: 'This is exactly how it will appear on the wall.',
    send: 'Send Kudos',
    sending: 'Sending…',
    errNoRecipient: 'Choose at least one person',
    errNoMessage: 'A recognition without a message is not a recognition',
    errShortMessage: 'At least {{count, number}} characters',
    errNoTag: 'Pick at least one tag',
    errAmount: 'Between {{min, number}} and {{max, number}}',
    errNotEnough: 'You only have {{amount}} left to give',
    errSelf: 'You cannot recognise yourself',
    sent_one: 'Sent to {{names}}',
    sent_other: 'Sent to {{names}}',
    capNote:
      'Only the first {{amount}} received from any one colleague per season becomes spendable — beyond that it still counts as appreciation.',
  },

  profile: {
    title: 'Profile',
    joined: 'Joined {{date}}',
    walletHeading: 'Wallets',
    historyHeading: 'History',
    badgesHeading: 'Badges',
    tagsHeading: 'Recognised for',
    noBadges: 'No badges yet',
    receivedFrom: 'From {{count, number}} colleagues',
  },

  leaderboard: {
    title: 'Leaderboard',
    mostAppreciated: 'Most Appreciated',
    mostGenerous: 'Most Generous',
    rising: 'Rising',
    thisSeason: 'This season',
    scopeCompany: 'Company',
    yourRow: 'Your position',
    rank: '#',
    person: 'Person',
    tagMix: 'Tags',
    earned: 'Earned',
    change: 'Change',
  },

  rewards: {
    title: 'Rewards',
    affordableNow: 'Affordable now',
    cost: '{{amount}}',
    outOfStock: 'Out of stock',
    dailyLimit: 'Limit {{count, number}} per day',
    buy: 'Buy',
    vendors: 'Suppliers',
    allVendors: 'All',
    cafe: 'Café',
    voucherNote: 'Show the code at the counter. It is valid for {{minutes, number}} minutes.',
  },

  explorer: {
    title: 'Recognition explorer',
    table: 'Table',
    timeline: 'Timeline',
    graph: 'Graph',
    exportCsv: 'Export CSV',
  },

  nudges: {
    title: 'Nudges',
    youHave: 'You have {{amount}} and {{days}}',
    give: 'Give some away',
  },

  errors: {
    boundaryTitle: 'Something broke on this screen',
    boundaryBody:
      'The rest of Kudora is fine. Reloading this screen usually fixes it; if it keeps happening, the details below help us find it.',
    boundaryReload: 'Reload this screen',
    boundaryHome: 'Back to the wall',
    boundaryDetails: 'Technical details',
    notFoundTitle: 'That page does not exist',
    notFoundBody: 'The link may be old, or the recognition may have been removed.',
    loadFailed: 'Could not load this',
    loadFailedBody: 'The connection dropped or the server is busy.',
  },

  celebrations: {
    title: 'Celebrations',
    today: 'Today',
    soon: 'Coming up',
    nobodyToday: 'Nobody today.',
    noneAtAll: 'Nothing in the next couple of weeks.',
    birthdayToday: 'Birthday today',
    birthdayOn: 'Birthday on {{when}}',
    anniversaryToday_one: '{{count, number}} year today',
    anniversaryToday_other: '{{count, number}} years today',
    anniversaryOn_one: '{{count, number}} year on {{when}}',
    anniversaryOn_other: '{{count, number}} years on {{when}}',
    thank: 'Write something for {{name}}',
  },

  admin: {
    title: 'Settings',
    subtitle: 'Company-wide rules. Changes apply from now on, never retroactively.',
    forbidden: 'You do not have access to this screen',
    forbiddenBody: 'Company settings are limited to administrators.',

    tabRewards: 'Rewards',
    rewardsIntro:
      'Prices apply to new requests only — anything already in the queue keeps the price it was requested at. Stock moves by one at a time, so two people correcting the same number both land.',
    rewardCost: 'Cost',
    rewardStock: 'Stock',
    rewardUnlimited: 'Unlimited',
    rewardNoVendor: 'No supplier',
    rewardRedemptions_one: '{{count, number}} redemption',
    rewardRedemptions_other: '{{count, number}} redemptions',
    rewardRetire: 'Retire',
    rewardRetired: 'Retired',
    rewardShowRetired: 'Show {{count, number}} retired',
    rewardHideRetired: 'Hide retired',
    rewardRetireHelp:
      'Retiring takes a reward out of the store. It is never deleted — every redemption, voucher and wishlist entry keeps pointing at it.',
    stockIncrease: 'Add one',
    stockDecrease: 'Remove one',
    stockManualReason: 'Adjusted by hand from the admin screen',
    tabVendors: 'Suppliers',
    vendorsIntro:
      'The company café is a supplier here, not a special case in the code. Add another counter or an external provider and the storefront gains a filter.',
    vendorSupplies_one: '{{count, number}} reward',
    vendorSupplies_other: '{{count, number}} rewards',
    vendorTemplate: 'New rewards start as {{type}}',
    vendorRetired: 'Retired',
    vendorRetire: 'Retire',
    vendorDelete: 'Remove',
    vendorReactivate: 'Bring back',
    vendorRetiredToast: 'Retired. Its rewards keep their supplier on record.',
    vendorDeleted: 'Removed. It had never supplied anything.',
    vendorRetireHelp:
      'A supplier with rewards is retired, never deleted — removing it would leave a hole in redemption history. One that has never supplied anything is removed outright.',
    tabSettings: 'Rules',
    tabAllowance: 'Allowance',
    tabLabels: 'Labels',

    groupAllowance: 'Allowance',
    groupRecognition: 'Recognition',
    groupAntiTrading: 'Anti-trading',
    groupCelebration: 'Celebrations',
    groupCafe: 'Café',

    usingDefault: 'Using the default',
    affectsMoney: 'Affects balances',
    unsavedChanges: '{{count, number}} unsaved',
    saveGroup: 'Save changes',
    saved: 'Saved',
    discard: 'Discard',
    saveFailed: 'Nothing was saved',
    lastChanged: 'Changed {{when}}',

    unitKudos: 'Kudos',
    unitMinutes: 'minutes',
    unitCharacters: 'characters',
    unitCount: 'per person',

    companyDefault: 'Company default',
    tierUser: 'Set for this person',
    tierRoleAndDepartment: 'Role and department rule',
    tierRole: 'Role rule',
    tierDepartment: 'Department rule',
    tierDefault: 'Company default',
    resolutionOrder: 'Person, then role, then department, then the company default.',

    overrides: 'Per-person amounts',
    overridesEmpty: 'Nobody has a personal amount. Everyone follows the rules above.',
    overrideReason: 'Reason',
    overrideRemove: 'Remove',
    rules: 'Rules',
    rulesEmpty: 'No rules yet. Everyone gets the company default.',
    ruleInactive: 'Inactive',

    labelsIntro:
      'The weight is applied when a label is picked; the suggestion only pre-fills the amount and is never enforced.',
    labelWeight: 'Weight',
    labelSuggested: 'Suggested amount',
    labelUses: '{{count, number}} uses',
    labelRetire: 'Retire',
    labelRetired: 'Retired',
    labelRetireHelp:
      'Retiring hides a label from the composer. Recognitions that already carry it keep it.',
    labelActive: 'Active',
  },

  a11y: {
    coinColumn: 'Giving allowance',
    avatarOf: '{{name}}',
    reactedBy: 'Reacted by {{names}}',
    openComposer: 'Open the composer',
    mainNavigation: 'Main navigation',
    feedRegion: 'Recognition feed',
  },
};

/**
 * Note the deliberate absence of `as const`: values stay `string`, so `fa.ts`
 * must supply every key but may supply any text for it.
 */
export type Resources = typeof en;
