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
 */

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

export function getCsrfToken(): string | null {
  return csrfToken;
}
