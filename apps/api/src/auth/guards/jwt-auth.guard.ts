/**
 * The global authentication guard.
 *
 * Registered app-wide in app.module.ts, so authentication is the default and
 * `@Public()` is the exception. Every route in Kudora moves or exposes someone's
 * money or someone's private message; a route that forgot its guard is not a
 * degraded experience, it is a data breach.
 */
import { Injectable } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';

import { AppException } from '../../common/errors.js';
import { IS_PUBLIC_KEY } from '../auth.decorators.js';
import { PrincipalService } from '../principal.service.js';
import { TokenService } from '../token.service.js';
import type { Principal } from '../principal.service.js';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly principals: PrincipalService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic === true) return true;

    const request = context.switchToHttp().getRequest<Request & { principal?: Principal }>();
    const token = extractBearerToken(request);
    if (token === null) {
      throw new AppException('UNAUTHENTICATED', 'An access token is required.');
    }

    const claims = await this.tokens.verifyAccessToken(token);
    // The database, not the token, decides who this person is and what they may do.
    const user = await this.principals.load(claims.sub);

    request.principal = {
      user,
      sessionId: claims.sid,
      impersonatorId: claims.obo ?? null,
    };
    return true;
  }
}

/**
 * Bearer tokens only. Query-string and cookie fallbacks are deliberately absent: a
 * token in a URL ends up in access logs, browser history and `Referer` headers, and
 * a token in a cookie is ambient — the browser attaches it to requests the app
 * did not make — which is exactly the surface a bearer header does not have.
 * That reasoning is now load-bearing rather than belt-and-braces: the CSRF token
 * check that used to sit behind it has been removed.
 */
export function extractBearerToken(request: Request): string | null {
  const header = request.get('authorization');
  if (header === undefined) return null;
  const [scheme, value] = header.split(' ');
  if (scheme === undefined || value === undefined) return null;
  if (scheme.toLowerCase() !== 'bearer') return null;
  const token = value.trim();
  return token.length === 0 ? null : token;
}
