/**
 * The navigation icon set.
 *
 * ── Drawn here rather than installed ─────────────────────────────────────────
 *
 * An icon library would be a dependency, a bundle cost and a second visual
 * vocabulary sitting beside a design system that already specifies its own
 * stroke weight and corner treatment. Twenty-four glyphs on one grid is less
 * code than the adapter that would make a library match.
 *
 * Every glyph: 24×24, stroke only, `currentColor`, 1.7 wide with round caps.
 * That means one icon inherits the colour of whatever row it sits in — the
 * active tab's white, the inactive tab's grey — with no per-state variants.
 *
 * ── They label, they do not replace the label ────────────────────────────────
 *
 * Each is `aria-hidden`, and every place that renders one also renders the
 * name. An icon-only bar asks people to learn a private alphabet, and the two
 * this product would need most — "give" and "wall" — have no icon anybody would
 * guess. The glyph is there to be recognised at a glance once you already know
 * the word.
 */

const PATHS: Record<string, readonly string[]> = {
  // Sheets of paper: the wall is what other people wrote.
  wall: ['M4 6.5A1.5 1.5 0 0 1 5.5 5h9A1.5 1.5 0 0 1 16 6.5v11H4z', 'M16 9h2.5A1.5 1.5 0 0 1 20 10.5v6a1.5 1.5 0 0 1-3 0', 'M7 9h6M7 12.5h6'],
  // A heart handed over. Not a plus: giving here is warmth, not arithmetic.
  give: ['M12 20s-6.5-4.2-6.5-8.6A3.4 3.4 0 0 1 12 9.4a3.4 3.4 0 0 1 6.5 2c0 4.4-6.5 8.6-6.5 8.6z'],
  profile: ['M12 12a3.6 3.6 0 1 0 0-7.2 3.6 3.6 0 0 0 0 7.2z', 'M5 19.5c0-3 3.1-4.8 7-4.8s7 1.8 7 4.8'],
  // A gift, which is what a birthday grant actually is.
  celebrations: ['M4.5 11h15v8.5h-15z', 'M3.5 7.5h17V11h-17z', 'M12 7.5v12', 'M12 7.5S10 4 8 4a2 2 0 0 0 0 3.5zM12 7.5S14 4 16 4a2 2 0 0 1 0 3.5z'],
  notifications: ['M6.5 9.5a5.5 5.5 0 0 1 11 0c0 4 1.5 5.5 1.5 5.5H5s1.5-1.5 1.5-5.5z', 'M10 18.5a2.2 2.2 0 0 0 4 0'],
  people: ['M9.5 11.5a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4z', 'M3.5 19c0-2.7 2.7-4.3 6-4.3s6 1.6 6 4.3', 'M16 5.6a3 3 0 0 1 0 5.8', 'M17.5 14.9c2 .5 3.5 1.8 3.5 3.6'],
  leaderboards: ['M5 20V12M12 20V5M19 20v-5'],
  surveys: ['M7 4.5h10a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-14a1 1 0 0 1 1-1z', 'M9.5 3.5h5v2.5h-5z', 'M9 12.5l2 2 4-4'],
  // A graph: who recognises whom.
  explorer: ['M12 6.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', 'M5.5 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', 'M18.5 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', 'M11 8.2 6.6 15M13 8.2 17.4 15M7.5 18h9'],
  rewards: ['M5 8.5h14l-1 11.5H6z', 'M8.5 8.5V6.8a3.5 3.5 0 0 1 7 0v1.7'],
  cafe: ['M4.5 8h12v6a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4z', 'M16.5 9.5h1.8a2.2 2.2 0 0 1 0 4.4h-1.8', 'M7 4.5v1.8M11 4.5v1.8'],
  // An in-tray: work that arrived.
  queue: ['M4 13.5 6.2 5.5h11.6L20 13.5v5H4z', 'M4 13.5h4l1 2.2h6l1-2.2h4'],
  catalogue: ['M4.5 5h6v6h-6zM13.5 5h6v6h-6zM4.5 13.5h6v6h-6zM13.5 13.5h6v6h-6z'],
  // A shopfront, which is what a supplier is here.
  vendors: ['M4 9.5h16v10H4z', 'M4 9.5 5.5 4.5h13L20 9.5', 'M9.5 19.5v-5h5v5'],
  settings: ['M4 8h10M18 8h2M4 16h2M10 16h10', 'M16 8a2 2 0 1 0-4 0 2 2 0 0 0 4 0z', 'M8 16a2 2 0 1 0 4 0 2 2 0 0 0-4 0z'],
  labels: ['M4.5 11V5.5a1 1 0 0 1 1-1H11l8 8-6.5 6.5-8-8z', 'M8 8.2h.01'],
  surveysAdmin: ['M7 4.5h10a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-14a1 1 0 0 1 1-1z', 'M9.5 3.5h5v2.5h-5z', 'M9 12.5l2 2 4-4'],
  // Stacked coins: the monthly allowance.
  allowances: ['M12 8.5c3.6 0 6.5-1 6.5-2.2S15.6 4 12 4 5.5 5.1 5.5 6.3 8.4 8.5 12 8.5z', 'M5.5 6.3v11.4c0 1.2 2.9 2.3 6.5 2.3s6.5-1.1 6.5-2.3V6.3', 'M5.5 12c0 1.2 2.9 2.2 6.5 2.2s6.5-1 6.5-2.2'],
  moderation: ['M12 3.5l7 2.7v5.4c0 4.2-2.9 7-7 8.9-4.1-1.9-7-4.7-7-8.9V6.2z', 'M9.5 12l1.8 1.8 3.4-3.6'],
  access: ['M14.5 4.5a5 5 0 0 1 0 10 5 5 0 0 1-3.4-1.3L9.5 15H7v2.5H4.5V15l6.6-6.6a5 5 0 0 1 3.4-3.9z', 'M16 8.5h.01'],
  // A person on a record card. Deliberately NOT the `people` glyph: that one is
  // the employee directory you browse, this is the staff file you correct, and
  // two nav rows with the same icon is two rows nobody can tell apart.
  personnel: [
    'M4.5 4.5h15v15h-15z',
    'M12 11.2a2.4 2.4 0 1 0 0-4.8 2.4 2.4 0 0 0 0 4.8z',
    'M8 16.6c0-1.9 1.8-3 4-3s4 1.1 4 3',
  ],
  // A banknote: the one screen where money leaves the company.
  payouts: ['M3.5 7h17v10h-17z', 'M12 14.4a2.4 2.4 0 1 0 0-4.8 2.4 2.4 0 0 0 0 4.8z', 'M6.5 10v.01M17.5 14v.01'],
  // A code being read at the counter.
  counter: ['M4.5 5.5h5v5h-5zM14.5 5.5h5v5h-5zM4.5 13.5h5v5h-5z', 'M14.5 13.5h2v2h-2zM17.5 16.5h2v2h-2z'],
  counterWallet: ['M4 7.5h13.5A1.5 1.5 0 0 1 19 9v8a1.5 1.5 0 0 1-1.5 1.5H5.5A1.5 1.5 0 0 1 4 17z', 'M4 7.5V6a1.5 1.5 0 0 1 1.5-1.5H15', 'M16 13.2h.01'],
  counterHistory: ['M12 20a8 8 0 1 0-7.7-10', 'M4 5v4h4', 'M12 8.5V12l2.5 1.6'],
  // A timeline: events strung down a line, which is what a change log is.
  changelog: [
    'M7.5 4.5v15',
    'M8.7 7a1.2 1.2 0 1 0-2.4 0 1.2 1.2 0 0 0 2.4 0z',
    'M8.7 12a1.2 1.2 0 1 0-2.4 0 1.2 1.2 0 0 0 2.4 0z',
    'M8.7 17a1.2 1.2 0 1 0-2.4 0 1.2 1.2 0 0 0 2.4 0z',
    'M11.5 7h8M11.5 12h6M11.5 17h7',
  ],
  more: ['M6 12h.01M12 12h.01M18 12h.01'],
  /*
   * The only DIRECTIONAL glyphs in the set, and the only ones that must be
   * mirrored in Persian: an arrow toward the previous month points left in
   * English and right in Persian. Everything else here is symmetric or
   * pictorial, so this is a special case rather than a rule the set follows.
   *
   * Drawn pointing toward the END of the line and flipped by CSS for the other
   * direction — one path, and the mirroring is a property of the layout rather
   * than a second asset that can drift from the first.
   */
  chevron: ['M9.5 5.5 16 12l-6.5 6.5'],
  close: ['M6 6l12 12M18 6L6 18'],

  /*
   * ── Actions ───────────────────────────────────────────────────────────────
   *
   * The set below is not navigation: these mark what a control DOES, and they
   * exist because the app had been spelling three of them with typographic
   * characters. A remove button drawn as `×` is a MULTIPLICATION SIGN — it
   * renders at whatever weight the text font decides, never matches the 1.7
   * stroke beside it, and in the labels editor the very same character is also
   * a real multiplier (`×2`). One glyph meaning two things on one screen is the
   * reason these are drawn rather than typed.
   */
  search: ['M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z', 'M16.1 16.1 20 20'],
  plus: ['M12 5.5v13M5.5 12h13'],
  check: ['M5 12.5l4.5 4.5L19 7.5'],
  trash: ['M5.5 7h13', 'M9.5 7V5.2a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1V7', 'M7 7l.9 11.6a1 1 0 0 0 1 .9h6.2a1 1 0 0 0 1-.9L17 7', 'M10.5 10.5v6M13.5 10.5v6'],
  // An arrow leaving a tray, not entering it: this is the direction data goes.
  export: ['M12 4.5v9.5', 'M8.5 10.5 12 14l3.5-3.5', 'M4.5 16.5v2a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-2'],
  refresh: ['M19.5 12a7.5 7.5 0 1 1-2.6-5.7', 'M19.5 4.5V9h-4.5'],
  // A triangle, because a circle reads as information and this is not.
  alert: ['M12 4.8 3.8 19h16.4z', 'M12 10v4', 'M12 16.6h.01'],
  // The IEC power glyph: a broken ring with a vertical bar.
  signOut: ['M12 3.5v7', 'M7.4 6.6a6.5 6.5 0 1 0 9.2 0'],
};

/**
 * `more` and a handful of others are dots or short strokes, which vanish at a
 * hairline weight. They are drawn with round caps at the same width as
 * everything else so a dot is a dot rather than an invisible zero-length line.
 */
export function NavIcon({ name, size = 21 }: { name: string; size?: number }) {
  const paths = PATHS[name];
  if (paths === undefined) return null;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

/** Whether a nav key has a glyph, so callers can lay out around a missing one. */
export const hasNavIcon = (name: string): boolean => PATHS[name] !== undefined;
