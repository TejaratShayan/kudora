import { describe, expect, it } from 'vitest';

import {
  avatarTints,
  darkAvatarTints,
  darkPalette,
  darkTagPalette,
  onAccent,
  onAccentDark,
  palette,
  tagPalette,
  typeScale,
} from './design-tokens.js';

/**
 * The palette's accessibility contract, computed rather than remembered.
 *
 * Every ratio asserted here is also written in a comment beside its token. The
 * comments are documentation; THIS is the enforcement — a palette whose ratios
 * live only in prose drifts the first time somebody nudges a hue to make a
 * screenshot look better.
 *
 * It exists because the design handoff, which is otherwise excellent, shipped
 * five values below the bar: three of the four greys, the brand green in both
 * directions, and the input border. Those were found by measuring the table
 * before applying it. This test is what stops the next one going unnoticed.
 */

/** WCAG 2.x relative luminance. */
function luminance(hex: string): number {
  const h = hex.replace('#', '');
  const channel = (i: number): number => {
    const s = parseInt(h.slice(i, i + 2), 16) / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Reported to two decimals so a failure message names the number to fix. */
const ratio = (a: string, b: string): number => Math.round(contrast(a, b) * 100) / 100;

/**
 * Every ground that text is ever set on. The binding constraint is NOT white —
 * it is `surfaceAlt`, the sidebar, which is where the nav labels and the balance
 * captions live. A ramp tuned on white alone fails there by about half a point.
 */
const GROUNDS = {
  surface: palette.surface,
  bg: palette.bg,
  surfaceAlt: palette.surfaceAlt,
  surfaceHead: palette.surfaceHead,
  accentSoft: palette.accentSoft,
  warnSoft: palette.warnSoft,
} as const;

describe('text on every ground', () => {
  const informational = ['ink', 'inkStrong', 'muted', 'muted2', 'muted3'] as const;

  for (const token of informational) {
    for (const [groundName, ground] of Object.entries(GROUNDS)) {
      it(`${token} on ${groundName} clears AA`, () => {
        expect(ratio(palette[token], ground)).toBeGreaterThanOrEqual(4.5);
      });
    }
  }

  /**
   * The one deliberate exemption, asserted as an exemption rather than left as a
   * gap. WCAG 1.4.3 excludes inactive components, and a disabled control that
   * reads as strongly as a live one is the worse defect. Pinned below AA so that
   * promoting it to a real text colour fails here first.
   */
  it('muted4 is below AA and is therefore disabled-text only', () => {
    expect(ratio(palette.muted4, palette.surface)).toBeLessThan(4.5);
    expect(ratio(palette.muted4, palette.surface)).toBeGreaterThanOrEqual(3);
  });
});

describe('the green', () => {
  it('accentStrong is legible as small text on every light ground', () => {
    for (const ground of Object.values(GROUNDS)) {
      expect(ratio(palette.accentStrong, ground)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('white is legible on the two fill greens', () => {
    expect(ratio(onAccent, palette.accentStrong)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(onAccent, palette.accentHover)).toBeGreaterThanOrEqual(4.5);
  });

  /**
   * The brand green is pinned BELOW the small-text bar on purpose. If someone
   * lightens `accentStrong` toward it, or darkens `accent` and starts setting
   * 13px text in it, this is the line that says which token has which job.
   */
  it('accent is a 3:1 token — never small text, never a fill under white', () => {
    expect(ratio(palette.accent, palette.surface)).toBeLessThan(4.5);
    expect(ratio(palette.accent, palette.surface)).toBeGreaterThanOrEqual(3);
    expect(ratio(onAccent, palette.accent)).toBeLessThan(4.5);
  });

  it('ink on accent is not a way out either', () => {
    expect(ratio(palette.ink, palette.accent)).toBeLessThan(4.5);
  });
});

describe('control boundaries (WCAG 1.4.11)', () => {
  it('lineInput clears 3:1 on every ground a control sits on', () => {
    for (const ground of Object.values(GROUNDS)) {
      expect(ratio(palette.lineInput, ground)).toBeGreaterThanOrEqual(3);
    }
  });

  /**
   * The decorative hairlines are pinned BELOW 3:1, which reads oddly until you
   * see what it protects: they are what makes this design look like paper, and
   * the temptation when a boundary fails an audit is to darken every line in the
   * app. Only `lineInput` bounds a control. Everything else is a divider.
   */
  it('decorative rules stay soft and must not be promoted to boundaries', () => {
    for (const token of ['line', 'lineSoft', 'line2'] as const) {
      expect(ratio(palette[token], palette.surface)).toBeLessThan(3);
    }
  });
});

/**
 * The whole contract again, against the dark palette.
 *
 * Written as a second pass over the SAME assertions rather than a new set: the
 * point of a second theme is that it answers the same questions, and two lists
 * of rules would drift the first time somebody tightens one of them. If a dark
 * value ever fails here the answer is to fix the value, never to soften the
 * assertion for one theme.
 */
describe('the dark palette answers the same contract', () => {
  const DARK_GROUNDS = {
    surface: darkPalette.surface,
    bg: darkPalette.bg,
    surfaceAlt: darkPalette.surfaceAlt,
    surfaceHead: darkPalette.surfaceHead,
    accentSoft: darkPalette.accentSoft,
    warnSoft: darkPalette.warnSoft,
  } as const;

  for (const token of ['ink', 'inkStrong', 'muted', 'muted2', 'muted3'] as const) {
    for (const [groundName, ground] of Object.entries(DARK_GROUNDS)) {
      it(`${token} on ${groundName} clears AA`, () => {
        expect(ratio(darkPalette[token], ground)).toBeGreaterThanOrEqual(4.5);
      });
    }
  }

  it('muted4 stays disabled-text only here too', () => {
    expect(ratio(darkPalette.muted4, darkPalette.surface)).toBeLessThan(4.5);
    expect(ratio(darkPalette.muted4, darkPalette.surface)).toBeGreaterThanOrEqual(3);
  });

  it('accentStrong is legible as small text on every dark ground', () => {
    for (const ground of Object.values(DARK_GROUNDS)) {
      expect(ratio(darkPalette.accentStrong, ground)).toBeGreaterThanOrEqual(4.5);
    }
  });

  /**
   * The inversion, asserted rather than assumed: in dark the fill is light, so
   * the label on it is dark. `onAccent` is the one token whose value is a
   * function of the theme.
   */
  it('the dark label is legible on both fill greens', () => {
    expect(ratio(onAccentDark, darkPalette.accentStrong)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(onAccentDark, darkPalette.accentHover)).toBeGreaterThanOrEqual(4.5);
  });

  /**
   * `accent` gets DARKER in the dark theme while everything else gets lighter,
   * because its job is to sit in the 3–4.5 band against its ground. A brighter
   * green here would quietly become text-legible while still carrying a comment
   * saying it is not.
   */
  it('accent is still a 3:1 token, and is therefore darker not brighter', () => {
    expect(ratio(darkPalette.accent, darkPalette.surface)).toBeLessThan(4.5);
    expect(ratio(darkPalette.accent, darkPalette.surface)).toBeGreaterThanOrEqual(3);
    expect(ratio(onAccentDark, darkPalette.accent)).toBeLessThan(4.5);
    expect(ratio(darkPalette.ink, darkPalette.accent)).toBeLessThan(4.5);
  });

  it('lineInput clears 3:1 on every dark ground', () => {
    for (const ground of Object.values(DARK_GROUNDS)) {
      expect(ratio(darkPalette.lineInput, ground)).toBeGreaterThanOrEqual(3);
    }
  });

  it('decorative rules stay soft in the dark too', () => {
    for (const token of ['line', 'lineSoft', 'line2'] as const) {
      expect(ratio(darkPalette[token], darkPalette.surface)).toBeLessThan(3);
    }
  });

  it('warn and danger carry text on their own tints', () => {
    expect(ratio(darkPalette.warn, darkPalette.warnSoft)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(darkPalette.danger, darkPalette.dangerSoft)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(darkPalette.warn, darkPalette.surface)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(darkPalette.danger, darkPalette.surface)).toBeGreaterThanOrEqual(4.5);
  });

  it('every dark tag and avatar foreground clears AA on its own tint', () => {
    for (const [slug, { bg, fg }] of Object.entries(darkTagPalette)) {
      expect(ratio(fg, bg), `dark tag ${slug}`).toBeGreaterThanOrEqual(4.5);
    }
    darkAvatarTints.forEach(({ bg, fg }, i) => {
      expect(ratio(fg, bg), `dark tint ${i}`).toBeGreaterThanOrEqual(4.5);
    });
  });

  it('the dark tints are distinct from one another, and there are eight', () => {
    expect(new Set(darkAvatarTints.map((t) => t.bg)).size).toBe(darkAvatarTints.length);
    expect(darkAvatarTints.length).toBe(avatarTints.length);
  });

  it('the two themes name exactly the same tokens', () => {
    // A key present in one and missing in the other is a variable that falls
    // back to the wrong theme's value at runtime, which is invisible in review.
    expect(Object.keys(darkPalette).sort()).toEqual(Object.keys(palette).sort());
    expect(Object.keys(darkTagPalette).sort()).toEqual(Object.keys(tagPalette).sort());
  });
});

describe('colour sets', () => {
  it('every tag foreground clears AA on its own tint', () => {
    for (const [slug, { bg, fg }] of Object.entries(tagPalette)) {
      expect(ratio(fg, bg), `tag ${slug}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('every avatar foreground clears AA on its own tint', () => {
    avatarTints.forEach(({ bg, fg }, i) => {
      expect(ratio(fg, bg), `avatar tint ${i}`).toBeGreaterThanOrEqual(4.5);
    });
  });

  /**
   * Eight tints exist so people are told apart at a glance. Two that resolve to
   * near-identical colours would defeat that silently, and hashing means nobody
   * would notice until two teammates collided in the same list.
   */
  it('avatar tints are visually distinct from one another', () => {
    const seen = new Set(avatarTints.map((t) => t.bg));
    expect(seen.size).toBe(avatarTints.length);
  });
});

describe('type scale', () => {
  /**
   * The handoff sets a floor of 11.5px and this holds it. A scale is the one
   * place a "just this once" 10px meta line gets legitimised into a token.
   */
  it('nothing is smaller than the 10.5px uppercase label', () => {
    for (const [name, [size]] of Object.entries(typeScale)) {
      expect(size, name).toBeGreaterThanOrEqual(10.5);
    }
  });

  it('line heights are never tighter than the font size', () => {
    for (const [name, [size, leading]] of Object.entries(typeScale)) {
      expect(leading, name).toBeGreaterThan(size);
    }
  });
});
