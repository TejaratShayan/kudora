/**
 * Server-side authorization.
 *
 * The roles it tests are the ones PrincipalService loaded from the database during
 * authentication — never a value from the request. There is no header, body field or
 * token claim anywhere in this system that a client can set to change what it is
 * allowed to do.
 */
import { Injectable } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';

import { AppException } from '../../common/errors.js';
import { REQUIRED_ROLES_KEY } from '../auth.decorators.js';
import type { Principal } from '../principal.service.js';
import type { RoleName } from '../../contracts/auth.contracts.js';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<readonly RoleName[] | undefined>(
      REQUIRED_ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (required === undefined || required.length === 0) return true;

    const request = context.switchToHttp().getRequest<Request & { principal?: Principal }>();
    const principal = request.principal;
    if (principal === undefined) {
      // A @Roles() route that is also @Public() — a configuration mistake. Denying
      // is the only safe interpretation.
      throw new AppException('UNAUTHENTICATED', 'This route requires an authenticated user.');
    }

    const held = new Set(principal.user.roles);
    if (required.some((role) => held.has(role))) return true;

    throw new AppException('FORBIDDEN', 'Your role does not permit this action.', {
      required: [...required],
    });
  }
}
