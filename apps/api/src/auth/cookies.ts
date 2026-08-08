/**
 * Cookie policy for the refresh flow, in one place.
 *
 * The refresh token is the only long-lived credential in the system, so its cookie
 * attributes are load-bearing:
 *
 *   httpOnly           JavaScript cannot read it, so an XSS bug cannot exfiltrate a
 *                      30-day session. The access token lives in memory instead and
 *                      is worth 15 minutes.
 *   sameSite=strict    The browser never attaches it to a cross-site request, which
 *                      is the primary CSRF defence. The token check is the second.
 *   path=/api/v1/auth  It is not sent to any other endpoint, so a bug in an
 *                      unrelated route cannot log the header containing it.
 *   secure             From COOKIE_SECURE; production refuses to boot with it false.
 *
 * The CSRF cookie is deliberately NOT httpOnly: a SPA has to read it to echo it in
 * the header, which is the whole mechanism of the double-submit pattern.
 */
import type { CookieOptions, Response } from 'express';

export const REFRESH_COOKIE = 'kudora_rt';
export const CSRF_COOKIE = 'kudora_csrf';
export const CSRF_HEADER = 'x-csrf-token';

/** Scoped so the refresh token is transmitted only to the endpoints that need it. */
export const REFRESH_COOKIE_PATH = '/api/v1/auth';

export interface CookieSettings {
  readonly domain: string;
  readonly secure: boolean;
}

function base(settings: CookieSettings): CookieOptions {
  return {
    sameSite: 'strict',
    secure: settings.secure,
    // `localhost` is set explicitly rather than omitted so the cookie behaves the
    // same in dev and prod. Note a Domain attribute makes the cookie available to
    // subdomains, which is intended: the web app and API are separate hosts.
    domain: settings.domain,
  };
}

export function setRefreshCookie(
  response: Response,
  token: string,
  expiresAt: Date,
  settings: CookieSettings,
): void {
  response.cookie(REFRESH_COOKIE, token, {
    ...base(settings),
    httpOnly: true,
    path: REFRESH_COOKIE_PATH,
    expires: expiresAt,
  });
}

export function setCsrfCookie(response: Response, token: string, settings: CookieSettings): void {
  response.cookie(CSRF_COOKIE, token, {
    ...base(settings),
    // Readable by the SPA on purpose — see the header comment.
    httpOnly: false,
    path: '/',
  });
}

/**
 * Clearing must repeat the exact attributes the cookie was set with. A
 * `clearCookie` without the matching path and domain leaves the original cookie in
 * place, so "logout" appears to work and the session survives.
 */
export function clearAuthCookies(response: Response, settings: CookieSettings): void {
  response.clearCookie(REFRESH_COOKIE, {
    ...base(settings),
    httpOnly: true,
    path: REFRESH_COOKIE_PATH,
  });
  response.clearCookie(CSRF_COOKIE, { ...base(settings), httpOnly: false, path: '/' });
}

export function readCookie(cookies: unknown, name: string): string | null {
  if (typeof cookies !== 'object' || cookies === null) return null;
  const value = (cookies as Record<string, unknown>)[name];
  return typeof value === 'string' && value.length > 0 ? value : null;
}
