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
 *                      is the CSRF defence — see the note below.
 *   path=/api/v1/auth  It is not sent to any other endpoint, so a bug in an
 *                      unrelated route cannot log the header containing it.
 *   secure             From COOKIE_SECURE; production refuses to boot with it false.
 *
 * `sameSite=strict` is now the ONLY CSRF defence — the double-submit token check
 * that used to sit behind it has been removed. It holds against a third-party
 * site, and it does not hold against another origin under the same registrable
 * domain: with `Domain=tejaratshayan.com` this cookie is attached to requests
 * from every subdomain, so any other app hosted there can drive /auth/refresh
 * and /auth/logout for a signed-in user. That is a deliberate, accepted trade.
 */
import type { CookieOptions, Response } from 'express';

export const REFRESH_COOKIE = 'kudora_rt';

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
}

export function readCookie(cookies: unknown, name: string): string | null {
  if (typeof cookies !== 'object' || cookies === null) return null;
  const value = (cookies as Record<string, unknown>)[name];
  return typeof value === 'string' && value.length > 0 ? value : null;
}
