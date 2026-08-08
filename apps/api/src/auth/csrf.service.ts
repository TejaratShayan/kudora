/**
 * CSRF protection for the cookie-authenticated endpoints.
 *
 * Only `/auth/refresh` and `/auth/logout` need it: every other route authenticates
 * with a bearer token, which a browser never attaches automatically and therefore
 * cannot be forged cross-site. Those two are the exception precisely because they
 * work off an ambient cookie.
 *
 * SameSite=Strict on the refresh cookie is the first defence and handles every
 * modern browser. This is the second, because "the browser will enforce it" is a
 * weak place to put the only control: SameSite is bypassed by same-site subdomain
 * takeover, it degrades on some embedded webviews, and a future decision to relax
 * the cookie to Lax (needed for any OAuth-style redirect back into the app) would
 * silently remove the protection with no code change to review.
 *
 * The token is signed rather than purely random so validity is verifiable without
 * server-side state. A stateless CSRF token means a horizontally scaled API needs no
 * shared session store for it, and an expired one is rejected on arithmetic rather
 * than on a cache lookup that might be a cache miss.
 */
import { createHmac, randomBytes } from 'node:crypto';

import { Injectable } from '@nestjs/common';

import { AppConfigService } from '../config/config.service.js';
import { TokenService } from './token.service.js';

/** Long enough to outlive any realistic form session, short enough to expire. */
const CSRF_TTL_MS = 12 * 60 * 60 * 1000;

@Injectable()
export class CsrfService {
  private readonly secret: Buffer;

  constructor(config: AppConfigService) {
    this.secret = Buffer.from(config.auth.csrfSecret, 'utf8');
  }

  /**
   * `<nonce>.<issuedAt>.<hmac>`.
   *
   * The nonce makes each token unique, so the cookie value cannot be pinned by an
   * attacker who can set cookies but not read them (the "cookie tossing" variant of
   * the double-submit weakness).
   */
  issue(): string {
    const nonce = randomBytes(24).toString('base64url');
    const issuedAt = Date.now().toString(36);
    return `${nonce}.${issuedAt}.${this.sign(nonce, issuedAt)}`;
  }

  private sign(nonce: string, issuedAt: string): string {
    return createHmac('sha256', this.secret).update(`${nonce}.${issuedAt}`).digest('base64url');
  }

  /**
   * Verifies that the header and the cookie carry the same token AND that the token
   * is one we issued and has not expired.
   *
   * Checking that the two match is what makes it a double-submit. Checking the
   * signature is what stops an attacker who can write a cookie from also choosing
   * the value in the header — without it, "cookie === header" is satisfied by any
   * attacker-chosen pair.
   */
  verify(cookieToken: string | null, headerToken: string | null): boolean {
    if (cookieToken === null || headerToken === null) return false;
    if (!TokenService.safeEquals(cookieToken, headerToken)) return false;

    const parts = cookieToken.split('.');
    if (parts.length !== 3) return false;
    const [nonce, issuedAt, signature] = parts;
    if (nonce === undefined || issuedAt === undefined || signature === undefined) return false;

    if (!TokenService.safeEquals(signature, this.sign(nonce, issuedAt))) return false;

    const issuedMs = Number.parseInt(issuedAt, 36);
    if (!Number.isFinite(issuedMs)) return false;
    // A token from the future is a clock problem or a forgery; either way, reject.
    const age = Date.now() - issuedMs;
    return age >= -60_000 && age <= CSRF_TTL_MS;
  }
}
