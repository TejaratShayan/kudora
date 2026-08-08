/**
 * Route metadata for the auth guards.
 *
 * The default is closed: JwtAuthGuard is registered globally, so a new controller is
 * authenticated unless it explicitly opts out with `@Public()`. The opposite default
 * — remembering to add a guard — fails silently and only in production.
 */
import { SetMetadata, createParamDecorator } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

import { AppException } from '../common/errors.js';
import type { Principal } from './principal.service.js';
import type { RoleName } from '../contracts/auth.contracts.js';

export const IS_PUBLIC_KEY = 'kudora:isPublic';
export const REQUIRED_ROLES_KEY = 'kudora:requiredRoles';
export const REQUIRE_CSRF_KEY = 'kudora:requireCsrf';

/** No authentication. Use sparingly; every use is a deliberate hole in the wall. */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC_KEY, true);

/**
 * Requires ANY of the listed roles (not all). Roles are additive in this system —
 * an HR_ADMIN is also an EMPLOYEE — so "any of" is the meaningful test.
 */
export const Roles = (...roles: readonly RoleName[]): MethodDecorator & ClassDecorator =>
  SetMetadata(REQUIRED_ROLES_KEY, roles);

/** Marks a route as cookie-authenticated and therefore needing the CSRF check. */
export const RequireCsrf = (): MethodDecorator & ClassDecorator => SetMetadata(REQUIRE_CSRF_KEY, true);

/**
 * Injects the authenticated principal.
 *
 * Throws rather than returning undefined when there is none: a handler that asked
 * for the current user on a `@Public()` route has a bug, and surfacing it as a 500
 * during development beats an `undefined.id` in production.
 */
export const CurrentUser = createParamDecorator(
  (property: keyof Principal | undefined, context: ExecutionContext): unknown => {
    const request = context.switchToHttp().getRequest<Request & { principal?: Principal }>();
    const principal = request.principal;
    if (principal === undefined) {
      throw new AppException('UNAUTHENTICATED', 'This route requires an authenticated user.');
    }
    return property === undefined ? principal : principal[property];
  },
);
