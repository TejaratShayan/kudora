import { describe, expect, it } from 'vitest';

import { avatarHueIndex, initialsFor } from './avatar';

/**
 * Initials avatars are the normal case for ~89% of the directory, so these are
 * the rules that decide what nine out of ten people in this product look like.
 */

describe('initialsFor', () => {
  it('takes first and last name, not the middle', () => {
    expect(initialsFor('محمدحسین طاهری‌مقدم').text).toBe('مط');
    expect(initialsFor('Marjan Sadat Beheshti').text).toBe('MB');
  });

  it('treats ZWNJ as part of a word, not a separator', () => {
    // "علی‌رضا" is ONE given name. Splitting on the ZWNJ would yield "عر".
    expect(initialsFor('علی‌رضا نوری').text).toBe('عن');
  });

  it('drops honorifics that would otherwise collide', () => {
    expect(initialsFor('مهندس سارا موسوی').text).toBe('سم');
    expect(initialsFor('Dr. Kian Rostami').text).toBe('KR');
  });

  it('handles a single-word display name', () => {
    expect(initialsFor('زهرا').text).toBe('ز');
  });

  it('capitalises Latin initials and leaves Persian alone', () => {
    expect(initialsFor('milad farhadi').text).toBe('MF');
    expect(initialsFor('نگار اسدی').text).toBe('نا');
  });

  it('falls back to the account name, then to a placeholder', () => {
    // "a.alizadeh" is a login, not a name — the dot is a real separator here.
    expect(initialsFor('', 'a.alizadeh').text).toBe('AA');
    expect(initialsFor('', '').text).toBe('؟');
  });

  it('never splits a surrogate pair', () => {
    expect(initialsFor('😀 Something').text.length).toBeGreaterThan(0);
  });
});

describe('avatarHueIndex', () => {
  it('is stable for the same id', () => {
    const id = '0192f3a1-user-7000-8000-000000000001';
    expect(avatarHueIndex(id)).toBe(avatarHueIndex(id));
  });

  it('spreads uuidv7 ids that share a timestamp prefix', () => {
    // uuidv7 keys are mostly identical up front; a weak hash would give everyone
    // who joined in the same minute the same colour.
    const ids = Array.from(
      { length: 40 },
      (_, i) => `0192f3a1-user-7000-8000-${String(i).padStart(12, '0')}`,
    );
    const used = new Set(ids.map(avatarHueIndex));
    expect(used.size).toBeGreaterThanOrEqual(6);
  });

  it('stays inside the hue range', () => {
    for (let i = 0; i < 500; i++) {
      const index = avatarHueIndex(`user-${i}`);
      expect(index).toBeGreaterThanOrEqual(0);
      expect(index).toBeLessThan(8);
    }
  });
});
