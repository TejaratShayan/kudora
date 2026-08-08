/**
 * Enforces the double-submit CSRF check on cookie-authenticated routes.
 *
 * Applied only where `@RequireCsrf()` is present — the refresh and logout endpoints.
 * Bearer-authenticated routes do not need it and adding it there would force every
 * API client, including non-browser ones, to carry a cookie for no security gain.
 */
import { Injectable } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';

import { AppException } from '../../common/errors.js';
import { CSRF_COOKIE, CSRF_HEADER, readCookie } from '../cookies.js';
import { CsrfService } from '../csrf.service.js';
import { REQUIRE_CSRF_KEY } from '../auth.decorators.js';

@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly csrf: CsrfService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<boolean | undefined>(REQUIRE_CSRF_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (required !== true) return true;

    const request = context.switchToHttp().getRequest<Request>();
    const cookieToken = readCookie(request.cookies, CSRF_COOKIE);
    const headerValue = request.get(CSRF_HEADER);
    const headerToken = headerValue === undefined ? null : headerValue;

    if (!this.csrf.verify(cookieToken, headerToken)) {
      // Deliberately uninformative: telling the caller whether the cookie, the
      // header or the signature was the problem helps only an attacker probing it.
      throw new AppException('CSRF_FAILED', 'CSRF validation failed.');
    }
    return true;
  }
}
