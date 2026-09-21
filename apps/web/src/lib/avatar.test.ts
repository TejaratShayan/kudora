import { describe, expect, it } from 'vitest';

import { avatarHueIndex, avatarSrc, initialsFor } from './avatar';
import { autoDir, toLatinDigits } from './format';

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

/**
 * The split-origin bug, pinned.
 *
 * `avatarUrl` is stored root-relative, so an `<img>` resolved it against the
 * PAGE's origin — the web host — while only the API host serves that path. The
 * symptom was a picture that loaded when pasted into an address bar and never
 * loaded inside the app.
 */
describe('avatarSrc', () => {
  const STORED = '/api/v1/users/019a2b3c-4d5e-7f80-9192-a3b4c5d6e7f8/avatar?v=1755000000000';
  // What VITE_API_BASE holds in the deployment this broke in.
  const SPLIT = 'https://kudora-api.tejaratshayan.com/api/v1';

  it('sends the request to the API HOST, not to the page it is rendered on', () => {
    expect(avatarSrc(STORED, SPLIT)).toBe(
      'https://kudora-api.tejaratshayan.com/api/v1/users/019a2b3c-4d5e-7f80-9192-a3b4c5d6e7f8/avatar?v=1755000000000',
    );
  });

  it('does not double the /api/v1 the stored path already carries', () => {
    // Both the stored value and the base carry it; concatenating gives
    // …/api/v1/api/v1/users/… and a 404 that looks exactly like the bug it fixed.
    expect(avatarSrc(STORED, SPLIT)).not.toContain('/api/v1/api/v1');
  });

  it('keeps the version stamp, which is what makes immutable caching safe', () => {
    expect(avatarSrc(STORED, SPLIT)).toContain('?v=1755000000000');
  });

  it('is a no-op when one host serves both — the single-origin deployment', () => {
    expect(avatarSrc(STORED, '/api/v1')).toBe(STORED);
  });

  it('leaves an absolute URL alone', () => {
    const url = 'https://cdn.example.invalid/photo.png';
    expect(avatarSrc(url)).toBe(url);
  });

  it("leaves the mock client's data URLs alone", () => {
    const url = 'data:image/png;base64,iVBORw0KGgo=';
    expect(avatarSrc(url)).toBe(url);
  });
});

/**
 * Retyping a number the field just showed you.
 *
 * The settings stepper displays Persian digits under `fa`, and became typeable
 * when its step dropped from 25 to 1. Without this conversion the first thing
 * anybody does — select the value, retype it — parses to NaN and is discarded.
 */
describe('toLatinDigits', () => {
  it('converts the digits the Persian UI actually renders', () => {
    expect(toLatinDigits('۱۴۰۵')).toBe('1405');
    expect(Number(toLatinDigits('۵۰۰'))).toBe(500);
  });

  it('also handles Arabic-Indic, which a pasted number may carry', () => {
    expect(toLatinDigits('٤٢')).toBe('42');
  });

  it('leaves Latin digits and everything else alone', () => {
    expect(toLatinDigits('1405')).toBe('1405');
    expect(toLatinDigits('۱۲ kudos')).toBe('12 kudos');
  });
});

/**
 * A Persian placeholder rendered left-aligned inside a Persian form.
 *
 * `dir="auto"` resolves from the element's VALUE, and a placeholder is not a
 * value — so an empty box had no strong character to read, fell back to LTR,
 * and put the prompt on the wrong side. It corrected itself the instant
 * somebody typed, which made it look like a flicker rather than a rule.
 */
describe('autoDir', () => {
  it('INHERITS while empty, so the placeholder follows the page', () => {
    // `undefined` means "no dir attribute" — the box takes the document's.
    expect(autoDir('')).toBeUndefined();
  });

  it('follows the content once there is any', () => {
    expect(autoDir('سلام')).toBe('auto');
    expect(autoDir('hello')).toBe('auto');
  });

  it('lets an explicit direction win, empty or not', () => {
    // The bilingual editor puts an ltr box beside an rtl one on purpose;
    // neither should ever follow what is typed into it.
    expect(autoDir('', 'rtl')).toBe('rtl');
    expect(autoDir('hello', 'rtl')).toBe('rtl');
    expect(autoDir('سلام', 'ltr')).toBe('ltr');
  });

  it('treats a space as content, because the reader can see the caret move', () => {
    // Not trimmed: `auto` will fall back to the page direction for a string with
    // no strong character anyway, so trimming would only add a rule to explain.
    expect(autoDir(' ')).toBe('auto');
  });
});
