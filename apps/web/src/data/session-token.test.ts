import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearTokens, getCsrfToken, setTokens } from './session-token';

/**
 * The CSRF token has to survive a page reload, and for a while it did not.
 *
 * The access token is deliberately memory-only: an XSS bug should not be able to
 * carry a 30-day session away. The CSRF token was stored the same way — and that
 * broke the one flow the design depends on. After a reload nothing is in memory,
 * so no `x-csrf-token` header was sent, so `/auth/refresh` answered CSRF_FAILED
 * and threw away a session the refresh cookie was still holding open.
 *
 * The API sets `kudora_csrf` without httpOnly precisely so the page can read it
 * back. These tests are the missing half.
 */

const cookieJar = { value: '' };

beforeEach(() => {
  cookieJar.value = '';
  clearTokens();
  vi.stubGlobal('document', {
    get cookie() {
      return cookieJar.value;
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  clearTokens();
});

describe('the CSRF token across a reload', () => {
  it('IS READ FROM THE COOKIE WHEN MEMORY IS EMPTY — the reload case', () => {
    cookieJar.value = 'kudora_csrf=abc.123.sig';
    // Exactly the state a fresh page load is in: nothing set, cookie present.
    expect(getCsrfToken()).toBe('abc.123.sig');
  });

  it('PREFERS MEMORY, because a rotation lands there first', () => {
    cookieJar.value = 'kudora_csrf=stale.value.sig';
    setTokens({ accessToken: 'a', csrfToken: 'fresh.value.sig' });
    // The browser's copy can lag the response that rotated it by a tick.
    expect(getCsrfToken()).toBe('fresh.value.sig');
  });

  it('FINDS IT BESIDE OTHER COOKIES, AND DOES NOT PREFIX-MATCH', () => {
    cookieJar.value = 'other=1; kudora_csrf=wanted.tok.sig; kudora_csrf_extra=no';
    expect(getCsrfToken()).toBe('wanted.tok.sig');

    // A name that merely starts with the real one must not satisfy the lookup.
    cookieJar.value = 'kudora_csrf_extra=no';
    expect(getCsrfToken()).toBeNull();
  });

  it('DECODES A PERCENT-ENCODED VALUE', () => {
    // Express encodes cookie values; the signature is base64url-ish but the
    // separator survives a round trip only if this decodes.
    cookieJar.value = `kudora_csrf=${encodeURIComponent('a b.c+d.sig')}`;
    expect(getCsrfToken()).toBe('a b.c+d.sig');
  });

  it('IS NULL WHEN THERE IS NEITHER, RATHER THAN AN EMPTY STRING', () => {
    // The request layer attaches the header only when this is non-null, and an
    // empty header would fail the guard in a way that reads like tampering.
    cookieJar.value = 'kudora_csrf=';
    expect(getCsrfToken()).toBeNull();
    cookieJar.value = '';
    expect(getCsrfToken()).toBeNull();
  });

  it('SURVIVES HAVING NO DOM AT ALL', () => {
    // The module is imported by the static-render tests, where `document` does
    // not exist and touching it throws.
    vi.unstubAllGlobals();
    vi.stubGlobal('document', undefined);
    expect(getCsrfToken()).toBeNull();
  });
});
