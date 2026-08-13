/**
 * Access tokens and rotating refresh tokens.
 *
 * ACCESS TOKEN — 15 minutes, HS256, sent in the Authorization header. It carries
 * identity, never authority: roles are resolved from the database on every request
 * (see PrincipalService). A 15-minute window in which a demoted admin keeps admin
 * rights is not acceptable, and "the token says so" is not server-side authorization.
 *
 * REFRESH TOKEN — opaque 48 random bytes in an httpOnly, SameSite=Strict cookie,
 * stored only as an HMAC. It is not a JWT: there is nothing for the client to read,
 * and a JWT here would be a bearer credential that stays valid until expiry even
 * after revocation, which is precisely what the rotation chain exists to prevent.
 *
 * ROTATION AND REPLAY — every refresh mints a new token, marks the old one revoked
 * and links them via `replacedBy` within a `familyId`. Presenting an already-revoked
 * token means it was captured and replayed (or the legitimate client raced and lost),
 * and the correct response is to destroy the entire family: the attacker's token and
 * the victim's are indistinguishable, so the only safe move is to invalidate both and
 * force a fresh login.
 */
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

import { Injectable, Logger } from '@nestjs/common';
import { SignJWT, jwtVerify, errors as joseErrors } from 'jose';

import { AppException } from '../common/errors.js';
import { AppConfigService } from '../config/config.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { RequestFingerprint } from '../audit/audit.service.js';

export const ACCESS_TOKEN_ISSUER = 'kudora';
export const ACCESS_TOKEN_AUDIENCE = 'kudora-api';

export interface AccessTokenClaims {
  /** Local user id — the person the request acts as. */
  readonly sub: string;
  /** Refresh-token family this access token belongs to; used for targeted logout. */
  readonly sid: string;
  readonly sam: string;
  /** Set only for impersonation: the admin actually behind the keyboard (§6.2). */
  readonly obo?: string;
}

interface RawClaims {
  readonly sub?: string;
  readonly sid?: unknown;
  readonly sam?: unknown;
  readonly obo?: unknown;
}

export interface IssuedRefreshToken {
  /** The value that goes in the cookie. Never stored anywhere in this form. */
  readonly token: string;
  readonly familyId: string;
  readonly expiresAt: Date;
  readonly id: string;
}

@Injectable()
export class TokenService {
  private readonly logger = new Logger(TokenService.name);
  private readonly accessKey: Uint8Array;
  private readonly refreshKey: Buffer;

  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
  ) {
    this.accessKey = new TextEncoder().encode(config.auth.accessSecret);
    this.refreshKey = Buffer.from(config.auth.refreshSecret, 'utf8');
  }

  get accessTtlSeconds(): number {
    return Math.floor(this.config.auth.accessTtlMs / 1000);
  }

  async signAccessToken(claims: AccessTokenClaims): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    const builder = new SignJWT({
      sid: claims.sid,
      sam: claims.sam,
      ...(claims.obo === undefined ? {} : { obo: claims.obo }),
    })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(claims.sub)
      .setIssuer(ACCESS_TOKEN_ISSUER)
      .setAudience(ACCESS_TOKEN_AUDIENCE)
      .setIssuedAt(now)
      .setExpirationTime(now + this.accessTtlSeconds);

    return builder.sign(this.accessKey);
  }

  async verifyAccessToken(token: string): Promise<AccessTokenClaims> {
    try {
      const { payload } = await jwtVerify(token, this.accessKey, {
        issuer: ACCESS_TOKEN_ISSUER,
        audience: ACCESS_TOKEN_AUDIENCE,
        algorithms: ['HS256'],
        // Pinning the algorithm list is what stops the `alg: none` and
        // HS256/RS256 confusion families of attack.
        clockTolerance: 5,
      });

      const raw = payload as RawClaims;
      if (typeof raw.sub !== 'string' || typeof raw.sid !== 'string' || typeof raw.sam !== 'string') {
        throw new AppException('TOKEN_INVALID', 'The access token is missing required claims.');
      }

      return {
        sub: raw.sub,
        sid: raw.sid,
        sam: raw.sam,
        ...(typeof raw.obo === 'string' ? { obo: raw.obo } : {}),
      };
    } catch (error) {
      if (error instanceof AppException) throw error;
      if (error instanceof joseErrors.JWTExpired) {
        throw new AppException('TOKEN_EXPIRED', 'The access token has expired.');
      }
      throw new AppException('TOKEN_INVALID', 'The access token is not valid.');
    }
  }

  /**
   * HMAC rather than a bare SHA-256.
   *
   * The token is 384 bits of CSPRNG output, so a plain hash would already be
   * preimage-safe. Keying it means a read-only database leak alone cannot be turned
   * into a lookup table of valid sessions — the attacker also needs
   * JWT_REFRESH_SECRET, which lives in the environment rather than the database.
   */
  private hash(token: string): string {
    return createHmac('sha256', this.refreshKey).update(token, 'utf8').digest('hex');
  }

  /**
   * Issues a refresh token.
   *
   * `familyId` is supplied when rotating (the chain continues) and omitted at login
   * (a new chain starts). One family per login means logging out of a phone does not
   * log you out of a laptop, while a replay on either kills only that device's chain.
   */
  async issueRefreshToken(input: {
    userId: string;
    familyId?: string;
    fingerprint?: RequestFingerprint;
  }): Promise<IssuedRefreshToken> {
    const token = randomBytes(48).toString('base64url');
    const familyId = input.familyId ?? randomUUID();
    const expiresAt = new Date(Date.now() + this.config.auth.refreshTtlMs);

    const row = await this.prisma.db.refreshToken.create({
      data: {
        userId: input.userId,
        tokenHash: this.hash(token),
        familyId,
        expiresAt,
        ip: input.fingerprint?.ip ?? null,
        userAgent: input.fingerprint?.userAgent ?? null,
      },
      select: { id: true },
    });

    return { token, familyId, expiresAt, id: row.id };
  }

  /**
   * Looks a presented refresh token up. Returns the stored row or null.
   *
   * The lookup is by HMAC, which is a unique-indexed column, so this is one index
   * probe regardless of how many sessions exist.
   */
  async findRefreshToken(token: string): Promise<{
    id: string;
    userId: string;
    familyId: string;
    expiresAt: Date;
    revokedAt: Date | null;
  } | null> {
    if (token.length === 0) return null;
    return this.prisma.db.refreshToken.findUnique({
      where: { tokenHash: this.hash(token) },
      select: { id: true, userId: true, familyId: true, expiresAt: true, revokedAt: true },
    });
  }

  /**
   * Rotates: revokes the presented token and links it to its replacement.
   *
   * Both writes happen in one transaction. A crash between them would otherwise
   * leave a live old token and a live new one — two valid credentials from one
   * refresh, which is exactly the state replay detection is supposed to make
   * impossible.
   */
  async rotate(input: {
    currentId: string;
    userId: string;
    familyId: string;
    fingerprint?: RequestFingerprint;
  }): Promise<IssuedRefreshToken> {
    const token = randomBytes(48).toString('base64url');
    const expiresAt = new Date(Date.now() + this.config.auth.refreshTtlMs);

    const created = await this.prisma.db.$transaction(async (tx) => {
      /**
       * REVOKE FIRST, CONDITIONALLY — this ordering is the race fix.
       *
       * Two requests presenting the same cookie used to both pass verification
       * and both reach this transaction; each created a child and re-revoked
       * the parent, leaving TWO live tokens from one refresh — precisely the
       * state replay detection exists to make impossible, minted by the server
       * itself whenever a browser fired two refreshes at once.
       *
       * `updateMany` with `revokedAt: null` in the filter is an atomic
       * compare-and-swap: exactly one transaction wins the row. The loser sees
       * count 0 and throws CONFLICT — which the caller treats like any failed
       * refresh, and the client's single-flight guard means a well-behaved
       * browser never hits it anyway.
       */
      const claimed = await tx.refreshToken.updateMany({
        where: { id: input.currentId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (claimed.count === 0) {
        throw new AppException('CONFLICT', 'This session was already refreshed.');
      }

      const next = await tx.refreshToken.create({
        data: {
          userId: input.userId,
          tokenHash: this.hash(token),
          familyId: input.familyId,
          expiresAt,
          ip: input.fingerprint?.ip ?? null,
          userAgent: input.fingerprint?.userAgent ?? null,
        },
        select: { id: true },
      });

      await tx.refreshToken.update({
        where: { id: input.currentId },
        data: { replacedBy: next.id },
      });

      return next;
    });

    return { token, familyId: input.familyId, expiresAt, id: created.id };
  }

  /**
   * Revokes every live token in a family. Called on logout and, critically, on
   * replay detection — see the header comment for why the whole family goes.
   */
  async revokeFamily(familyId: string): Promise<number> {
    const result = await this.prisma.db.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (result.count > 0) {
      this.logger.warn({ familyId, revoked: result.count }, 'Refresh token family revoked');
    }
    return result.count;
  }

  /**
   * Every session for a user — used when an administrator suspends an account.
   *
   * The directory sync deactivates leavers in the same breath as it revokes
   * their tokens, inside one transaction (see `UserProvisioningService.
   * deactivate`), so it does not come through here. The comment on this method
   * used to claim otherwise, which is how a method with no callers reads as
   * covered.
   */
  async revokeAllForUser(userId: string): Promise<number> {
    const result = await this.prisma.db.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return result.count;
  }

  /**
   * Constant-time comparison helper for the CSRF check.
   *
   * `===` on two strings short-circuits at the first differing byte, which leaks the
   * length of the matching prefix to a caller who can time the response.
   */
  static safeEquals(a: string, b: string): boolean {
    const bufferA = Buffer.from(a, 'utf8');
    const bufferB = Buffer.from(b, 'utf8');
    if (bufferA.length !== bufferB.length) return false;
    return timingSafeEqual(bufferA, bufferB);
  }
}
