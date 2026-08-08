import { describe, expect, it } from 'vitest';

import {
  SETTING_DEFINITIONS,
  SETTING_GROUPS,
  isEditableSetting,
  parseSettingsPatch,
  settingDefinition,
  validateSettingsPatch,
} from '../../src/settings/settings-registry.js';

/**
 * Feature 3 — the allow-list that stands between an admin form and every business
 * rule in the product.
 *
 * No database here on purpose: this is the pure decision layer, and the failures it
 * is meant to catch are all shape and range failures that a stored value would only
 * reveal later, in a coin calculation, as a wrong number rather than an error.
 */

const empty = new Map<string, unknown>();

describe('the registry itself', () => {
  it('every definition has a fallback that satisfies its own schema', () => {
    // The fallback is what the product runs on before anyone saves the form. A
    // fallback that its own validator would reject means the API refuses to save
    // the value it is already using — which reads as "the admin panel is broken".
    for (const definition of SETTING_DEFINITIONS) {
      const result = definition.schema.safeParse(definition.fallback);
      expect(result.success, `${definition.key} fallback is invalid`).toBe(true);
    }
  });

  it('every definition belongs to a declared group', () => {
    for (const definition of SETTING_DEFINITIONS) {
      expect(SETTING_GROUPS).toContain(definition.group);
    }
  });

  it('has no duplicate keys', () => {
    const keys = SETTING_DEFINITIONS.map((d) => d.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('carries both languages for every label and help text', () => {
    // A missing translation renders as a blank row in the other locale, which looks
    // like a bug and is one. RTL Persian is a first-class locale here, not a
    // stretch goal.
    for (const definition of SETTING_DEFINITIONS) {
      expect(definition.label.en.length, `${definition.key}.label.en`).toBeGreaterThan(0);
      expect(definition.label.fa.length, `${definition.key}.label.fa`).toBeGreaterThan(0);
      expect(definition.help.en.length, `${definition.key}.help.en`).toBeGreaterThan(0);
      expect(definition.help.fa.length, `${definition.key}.help.fa`).toBeGreaterThan(0);
    }
  });

  it('marks the money-touching keys as such', () => {
    // Not decoration: these are the keys an investigation reads first, and the ones
    // the UI has to warn about before saving.
    const money = SETTING_DEFINITIONS.filter((d) => d.affectsMoney).map((d) => d.key);
    expect(money).toContain('allowance.monthlyAmount');
    expect(money).toContain('antiTrading.pairSpendableCapPerSeason');
    expect(money).toContain('antiTrading.enabled');
    expect(money).toContain('celebration.birthdayGrantAmount');
    // A message length limit cannot change anybody's balance.
    expect(money).not.toContain('recognition.messageMaxLength');
  });

  it('exposes a lookup for a known key and nothing for an unknown one', () => {
    expect(settingDefinition('allowance.monthlyAmount')?.group).toBe('allowance');
    expect(settingDefinition('allowance.monthlyAmountt')).toBeUndefined();
    expect(isEditableSetting('recognition.maxAmount')).toBe(true);
    expect(isEditableSetting('auth.jwtSecret')).toBe(false);
  });
});

describe('validateSettingsPatch — per-key rules', () => {
  it('accepts a well-formed patch', () => {
    expect(validateSettingsPatch(empty, { 'recognition.maxAmount': 250 })).toEqual([]);
  });

  it('REFUSES A KEY THAT IS NOT IN THE REGISTRY', () => {
    // The failure this prevents: a typo creates a row nothing ever reads, the form
    // says "saved", and the rule silently never changes.
    const issues = validateSettingsPatch(empty, { 'recogniton.maxAmount': 250 });
    expect(issues).toHaveLength(1);
    expect(issues[0]?.key).toBe('recogniton.maxAmount');
  });

  it('refuses a key that exists in the table but is not meant to be edited', () => {
    // `auth.loginMaxAttemptsPerWindow` is read from Setting by the login throttle,
    // but raising it through a web form is a security decision, not a product one.
    expect(validateSettingsPatch(empty, { 'auth.loginMaxAttemptsPerWindow': 1000 })).toHaveLength(
      1,
    );
  });

  it('refuses a value of the wrong type', () => {
    expect(validateSettingsPatch(empty, { 'recognition.maxAmount': 'lots' })).toHaveLength(1);
    expect(validateSettingsPatch(empty, { 'allowance.rollover': 'yes' })).toHaveLength(1);
  });

  it('refuses a fractional amount — Kudos are whole', () => {
    expect(validateSettingsPatch(empty, { 'allowance.monthlyAmount': 500.5 })).toHaveLength(1);
  });

  it('refuses values outside the range the product can survive', () => {
    expect(validateSettingsPatch(empty, { 'allowance.monthlyAmount': -1 })).toHaveLength(1);
    expect(validateSettingsPatch(empty, { 'recognition.maxTags': 0 })).toHaveLength(1);
    expect(validateSettingsPatch(empty, { 'cafe.voucherCodeLength': 3 })).toHaveLength(1);
    expect(validateSettingsPatch(empty, { 'antiTrading.reciprocityReviewScore': 1.5 })).toHaveLength(
      1,
    );
  });

  it('allows a pair cap of 0, which means "no cap"', () => {
    // Distinct from turning enforcement off, and both are legitimate.
    expect(
      validateSettingsPatch(empty, { 'antiTrading.pairSpendableCapPerSeason': 0 }),
    ).toEqual([]);
  });

  it('validates the anniversary milestone table structurally', () => {
    expect(
      validateSettingsPatch(empty, { 'celebration.anniversaryYearTable': { '5': 1000 } }),
    ).toEqual([]);
    // A non-numeric key would sit in the table forever, matching nobody.
    expect(
      validateSettingsPatch(empty, { 'celebration.anniversaryYearTable': { five: 1000 } }),
    ).toHaveLength(1);
    expect(
      validateSettingsPatch(empty, { 'celebration.anniversaryYearTable': { '5': -100 } }),
    ).toHaveLength(1);
  });
});

describe('validateSettingsPatch — rules that span two keys', () => {
  it('refuses a minimum send above the maximum, both in one patch', () => {
    const issues = validateSettingsPatch(empty, {
      'recognition.minAmount': 200,
      'recognition.maxAmount': 100,
    });
    expect(issues).toHaveLength(1);
    expect(issues[0]?.message).toMatch(/smallest send/i);
  });

  it('CHECKS AGAINST THE MERGED STATE, not the patch alone', () => {
    // The real-world version: an admin lowers the maximum today and raises the
    // minimum tomorrow. Each request is individually harmless; the state they leave
    // behind makes every send fail. Validating the patch in isolation would let both
    // through.
    const current = new Map<string, unknown>([['recognition.maxAmount', 100]]);
    const issues = validateSettingsPatch(current, { 'recognition.minAmount': 200 });
    expect(issues).toHaveLength(1);
    expect(issues[0]?.key).toBe('recognition.minAmount');
  });

  it('falls back to the registry default for a key that has never been saved', () => {
    // A fresh database has no rows at all, so "the current maximum" is the fallback.
    // Without this, the first ever save could create an impossible pair.
    const issues = validateSettingsPatch(empty, { 'recognition.minAmount': 9_000 });
    expect(issues).toHaveLength(1);
  });

  it('accepts a patch that fixes both sides at once', () => {
    const current = new Map<string, unknown>([['recognition.maxAmount', 100]]);
    expect(
      validateSettingsPatch(current, {
        'recognition.minAmount': 200,
        'recognition.maxAmount': 400,
      }),
    ).toEqual([]);
  });

  it('applies the same rule to message lengths', () => {
    expect(
      validateSettingsPatch(empty, {
        'recognition.messageMinLength': 400,
        'recognition.messageMaxLength': 100,
      }),
    ).toHaveLength(1);
  });

  it('reports only the per-key problem when there is one, not the consequences too', () => {
    // An admin who typed a letter into a number field should see "that is not a
    // number", not that plus three cross-key complaints caused by it.
    const issues = validateSettingsPatch(empty, {
      'recognition.minAmount': 'lots',
      'recognition.maxAmount': 50,
    });
    expect(issues).toHaveLength(1);
    expect(issues[0]?.key).toBe('recognition.minAmount');
  });
});

describe('parseSettingsPatch', () => {
  it('returns the coerced values for known keys and drops the rest', () => {
    const parsed = parseSettingsPatch({
      'recognition.maxAmount': 250,
      'not.a.key': 1,
    });
    expect(parsed.get('recognition.maxAmount')).toBe(250);
    expect(parsed.has('not.a.key')).toBe(false);
  });
});
