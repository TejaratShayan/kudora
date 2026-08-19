/**
 * The access token, and the only place in the app that holds one.
 *
 * IT IS IN MEMORY, DELIBERATELY. The API issues a 15-minute bearer access token
 * in the login response body plus a rotating httpOnly refresh cookie the page
 * cannot read. Putting the access token in `localStorage` would undo that: XSS
 * anywhere in the app would hand an attacker a token they could take away and
 * replay, whereas a variable in a module dies with the tab.
 *
 * The cost is that a page reload starts with no token, which is why
 * `refreshSession()` runs once at boot — the refresh cookie survives the reload
 * even though the token does not, so the session does too.
 *
 * The CSRF token is stored beside it because `/auth/refresh` and `/auth/logout`
 * authenticate with the ambient cookie, and the header is what makes accepting
 * an ambient cookie safe.
 *
 * ── …but the CSRF token has a second home, and must ──────────────────────────
 *
 * Memory alone breaks the boot refresh described above, and breaks it in the
 * one case it exists for. After a reload there is no token in memory, so no
 * `x-csrf-token` header is sent, so `/auth/refresh` — which requires it —
 * answers CSRF_FAILED and the session the refresh cookie was still holding open
 * is thrown away. Every reload logged the user out.
 *
 * The cookie is the fix and always was: the API sets `kudora_csrf` WITHOUT
 * httpOnly precisely so the page can read it back, which is the whole mechanism
 * of double-submit. Reading it here is the missing half.
 */

const CSRF_COOKIE = 'kudora_csrf';

/**
 * The token as the browser holds it, or null.
 *
 * Guarded on `typeof document` because this module is imported by tests that
 * render without a DOM, where touching `document` throws rather than returning
 * nothing.
 */
function csrfFromCookie(): string | null {
  if (typeof document === 'undefined') return null;
  for (const part of document.cookie.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === CSRF_COOKIE) {
      const value = rest.join('=');
      return value.length > 0 ? decodeURIComponent(value) : null;
    }
  }
  return null;
}

let accessToken: string | null = null;
let csrfToken: string | null = null;

export function setTokens(next: { accessToken: string; csrfToken: string }): void {
  accessToken = next.accessToken;
  csrfToken = next.csrfToken;
}

export function clearTokens(): void {
  accessToken = null;
  csrfToken = null;
}

export function getAccessToken(): string | null {
  return accessToken;
}

/**
 * Memory first, cookie second.
 *
 * Memory wins because a rotation updates it in the same tick as the response,
 * while the cookie the browser holds may still be the previous value for a
 * moment. The cookie is the fallback that carries a session across a reload.
 */
export function getCsrfToken(): string | null {
  return csrfToken ?? csrfFromCookie();
}
