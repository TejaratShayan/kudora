import { Module } from '@nestjs/common';

import { DirectoryModule } from '../directory/directory.module.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { CsrfService } from './csrf.service.js';
import { PrincipalService } from './principal.service.js';
import { RateLimitPruneJob } from './rate-limit-prune.job.js';
import { RateLimitService } from './rate-limit.service.js';
import { RoleResolverService } from './role-resolver.service.js';
import { TokenService } from './token.service.js';
import { CsrfGuard } from './guards/csrf.guard.js';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import { RolesGuard } from './guards/roles.guard.js';

/**
 * The guards are exported as ordinary providers rather than bound here with
 * APP_GUARD. Binding happens once, in AppModule, so the whole application's
 * security posture is visible in one file instead of being distributed across
 * feature modules where a missing binding is invisible.
 */
@Module({
  imports: [DirectoryModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    TokenService,
    CsrfService,
    PrincipalService,
    RoleResolverService,
    RateLimitService,
    RateLimitPruneJob,
    JwtAuthGuard,
    RolesGuard,
    CsrfGuard,
  ],
  exports: [
    AuthService,
    TokenService,
    CsrfService,
    PrincipalService,
    RoleResolverService,
    RateLimitService,
    JwtAuthGuard,
    RolesGuard,
    CsrfGuard,
  ],
})
export class AuthModule {}
