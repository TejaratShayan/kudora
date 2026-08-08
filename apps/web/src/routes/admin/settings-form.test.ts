import { describe, expect, it } from 'vitest';

import {
  countPending,
  groupSettings,
  isSameValue,
  parseSettingInput,
  pendingChanges,
} from './settings-form';
import type { SettingDto } from '@/data/types';

const setting = (over: Partial<SettingDto>): SettingDto => ({
  key: 'recognition.maxAmount',
  group: 'recognition',
  kind: 'int',
  unit: 'kudos',
  affectsMoney: true,
  label: { en: 'Largest send', fa: 'بیشترین مقدار ارسال' },
  help: { en: 'Per recipient.', fa: 'به ازای هر گیرنده.' },
  value: 100,
  isDefault: false,
  defaultValue: 100,
  updatedBy: null,
  updatedAt: null,
  ...over,
});

describe('parseSettingInput', () => {
  it('reads whole numbers and truncates a stray decimal', () => {
    expect(parseSettingInput('int', '250')).toBe(250);
    // Kudos are whole; a browser that lets 12.7 through must not send it.
    expect(parseSettingInput('int', '12.7')).toBe(12);
  });

  it('returns null for an empty or unparseable number, rather than 0', () => {
    // 0 is a MEANINGFUL value for several keys (a pair cap of 0 means no cap), so
    // an empty field must never collapse into it.
    expect(parseSettingInput('int', '')).toBeNull();
    expect(parseSettingInput('int', '   ')).toBeNull();
    expect(parseSettingInput('int', 'lots')).toBeNull();
  });

  it('keeps the fraction for a ratio', () => {
    expect(parseSettingInput('ratio', '0.85')).toBe(0.85);
  });

  it('parses JSON and returns null for malformed input instead of throwing', () => {
    expect(parseSettingInput('json', '{"5": 1000}')).toEqual({ '5': 1000 });
    expect(parseSettingInput('json', '{"5": ')).toBeNull();
  });

  it('reads a checkbox as a boolean', () => {
    expect(parseSettingInput('boolean', 'true')).toBe(true);
    expect(parseSettingInput('boolean', 'false')).toBe(false);
  });
});

describe('isSameValue', () => {
  it('compares JSON values structurally', () => {
    // A JSON setting is a fresh object on every read; reference equality would mark
    // it changed forever.
    expect(isSameValue({ '5': 1000 }, { '5': 1000 })).toBe(true);
    expect(isSameValue({ '5': 1000 }, { '5': 1001 })).toBe(false);
  });

  it('treats null and undefined alike', () => {
    expect(isSameValue(null, undefined)).toBe(true);
  });
});

describe('pendingChanges', () => {
  const settings = [
    setting({ key: 'recognition.maxAmount', value: 100 }),
    setting({ key: 'recognition.minAmount', value: 5 }),
  ];

  it('is empty when nothing has been touched', () => {
    expect(pendingChanges(settings, {})).toEqual({});
    expect(countPending(settings, {})).toBe(0);
  });

  it('SENDS NOTHING FOR A VALUE RETYPED TO WHAT IT ALREADY WAS', () => {
    // Every no-op write is an audit row somebody has to read past during an
    // incident, and one more chance to clobber a colleague's change.
    expect(pendingChanges(settings, { 'recognition.maxAmount': 100 })).toEqual({});
  });

  it('sends only the keys that genuinely moved', () => {
    expect(
      pendingChanges(settings, { 'recognition.maxAmount': 250, 'recognition.minAmount': 5 }),
    ).toEqual({ 'recognition.maxAmount': 250 });
  });

  it('HOLDS BACK A FIELD THAT COULD NOT BE PARSED', () => {
    // Mid-edit, a cleared number field is null. Sending it would ask the server to
    // store a null the registry rejects — an error for a keystroke, not a change.
    expect(pendingChanges(settings, { 'recognition.maxAmount': null })).toEqual({});
  });

  it('treats a never-saved key as changed even when set to its own default', () => {
    // `isDefault` means no row exists: the product is running on the code's opinion.
    // Committing the company to that same number is a real change.
    const fresh = [setting({ key: 'cafe.voucherTtlMinutes', value: 15, isDefault: true })];
    expect(pendingChanges(fresh, { 'cafe.voucherTtlMinutes': 20 })).toEqual({
      'cafe.voucherTtlMinutes': 20,
    });
  });

  it('detects a change in a JSON-valued setting', () => {
    const json = [
      setting({ key: 'celebration.anniversaryYearTable', kind: 'json', value: { '5': 1000 } }),
    ];
    expect(pendingChanges(json, { 'celebration.anniversaryYearTable': { '5': 1000 } })).toEqual({});
    expect(
      pendingChanges(json, { 'celebration.anniversaryYearTable': { '5': 1500 } }),
    ).toEqual({ 'celebration.anniversaryYearTable': { '5': 1500 } });
  });

  it('counts a boolean flipped to false as a change, not as absence', () => {
    const flag = [setting({ key: 'antiTrading.enabled', kind: 'boolean', value: true })];
    expect(pendingChanges(flag, { 'antiTrading.enabled': false })).toEqual({
      'antiTrading.enabled': false,
    });
  });
});

describe('groupSettings', () => {
  it('follows the order the server declared', () => {
    const grouped = groupSettings({
      groups: ['allowance', 'recognition'],
      settings: [
        setting({ key: 'recognition.maxAmount', group: 'recognition' }),
        setting({ key: 'allowance.monthlyAmount', group: 'allowance' }),
      ],
    });
    expect(grouped.map((g) => g.group)).toEqual(['allowance', 'recognition']);
  });

  it('still shows a setting whose group the server did not declare', () => {
    // A new group added to the API must not make its settings invisible here.
    const grouped = groupSettings({
      groups: ['allowance'],
      settings: [
        setting({ key: 'allowance.monthlyAmount', group: 'allowance' }),
        setting({ key: 'surveys.minResponses', group: 'surveys' }),
      ],
    });
    expect(grouped.map((g) => g.group)).toEqual(['allowance', 'surveys']);
  });

  it('omits a declared group that has no settings', () => {
    const grouped = groupSettings({
      groups: ['allowance', 'cafe'],
      settings: [setting({ key: 'allowance.monthlyAmount', group: 'allowance' })],
    });
    expect(grouped.map((g) => g.group)).toEqual(['allowance']);
  });
});
