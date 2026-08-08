/**
 * Auth HTTP surface. Cookie mechanics only — every decision lives in AuthService.
 */
import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';

import { fingerprintOf } from '../audit/audit.service.js';
import { ApiErrorResponses, ApiZodBody, ApiZodResponse } from '../common/openapi/zod-api.decorators.js';
import { AppException } from '../common/errors.js';
import { AppConfigService } from '../config/config.service.js';
import {
  DevLoginRequestDto,
  ImpersonateRequestDto,
  LoginRequestDto,
  LoginResponseDto,
  MeResponseDto,
  OkResponseDto,
} from '../contracts/auth.contracts.js';
import { AuthService } from './auth.service.js';
import { CurrentUser, Public, RequireCsrf, Roles } from './auth.decorators.js';
import { REFRESH_COOKIE, clearAuthCookies, readCookie, setCsrfCookie, setRefreshCookie } from './cookies.js';
import type { SessionTokens } from './auth.service.js';
import type { Principal } from './principal.service.js';
import type { LoginResponse, MeResponse, OkResponse } from '../contracts/auth.contracts.js';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: AppConfigService,
  ) {}

  private get cookieSettings() {
    return { domain: this.config.auth.cookieDomain, secure: this.config.auth.cookieSecure };
  }

  /** Sets both cookies and returns the JSON body. Used by login, dev-login, refresh. */
  private issue(response: Response, session: SessionTokens): LoginResponse {
    setRefreshCookie(response, session.refreshToken, session.refreshExpiresAt, this.cookieSettings);
    setCsrfCookie(response, session.csrfToken, this.cookieSettings);
    return {
      accessToken: session.accessToken,
      expiresIn: session.expiresIn,
      tokenType: 'Bearer',
      csrfToken: session.csrfToken,
      user: session.user,
    };
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Sign in against Active Directory',
    description:
      'Username is a sAMAccountName. Returns a 15-minute access token in the body and sets a rotating refresh token as an httpOnly, SameSite=Strict cookie.',
  })
  @ApiZodBody(LoginRequestDto)
  @ApiZodResponse(HttpStatus.OK, LoginResponseDto, 'Signed in')
  @ApiErrorResponses(HttpStatus.UNAUTHORIZED, HttpStatus.TOO_MANY_REQUESTS, HttpStatus.SERVICE_UNAVAILABLE)
  async login(
    @Body() body: LoginRequestDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<LoginResponse> {
    const { username, password } = body;
    const session = await this.auth.login(username, password, fingerprintOf(request));
    return this.issue(response, session);
  }

  /**
   * §3.6. Registered unconditionally so the route table does not change shape
   * between environments, and refused inside — a route that exists only in some
   * builds is a route nobody tests.
   */
  @Public()
  @Post('dev-login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Sign in as any seeded user without a directory (development only)',
    description:
      'Enabled by DEV_AUTH_BYPASS. Returns 404 when disabled, and the API refuses to boot with it enabled under NODE_ENV=production.',
  })
  @ApiZodBody(DevLoginRequestDto)
  @ApiZodResponse(HttpStatus.OK, LoginResponseDto, 'Signed in')
  @ApiErrorResponses(HttpStatus.NOT_FOUND, HttpStatus.UNAUTHORIZED)
  async devLogin(
    @Body() body: DevLoginRequestDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<LoginResponse> {
    if (!this.config.auth.devAuthBypass) {
      throw new AppException('FEATURE_DISABLED', 'Not found.');
    }
    const { username } = body;
    const session = await this.auth.devLogin(username, fingerprintOf(request));
    return this.issue(response, session);
  }

  /**
   * Public because the access token is expected to have expired — that is the whole
   * reason to call it. Authentication comes from the refresh cookie, and the CSRF
   * check is what makes accepting an ambient cookie safe.
   */
  @Public()
  @RequireCsrf()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Rotate the refresh token and mint a new access token',
    description:
      'Requires the refresh cookie plus a matching x-csrf-token header. Presenting an already-rotated token revokes the entire token family.',
  })
  @ApiZodResponse(HttpStatus.OK, LoginResponseDto, 'Rotated')
  @ApiErrorResponses(HttpStatus.UNAUTHORIZED, HttpStatus.FORBIDDEN)
  async refresh(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<LoginResponse> {
    const presented = readCookie(request.cookies, REFRESH_COOKIE);
    try {
      const session = await this.auth.refresh(presented, fingerprintOf(request));
      return this.issue(response, session);
    } catch (error) {
      // A failed refresh always ends with the client holding no cookies. Leaving a
      // dead refresh cookie in place makes the SPA retry forever against a token
      // that will never work again.
      clearAuthCookies(response, this.cookieSettings);
      throw error;
    }
  }

  @Public()
  @RequireCsrf()
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke this device’s session' })
  @ApiZodResponse(HttpStatus.OK, OkResponseDto, 'Signed out')
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OkResponse> {
    await this.auth.logout(readCookie(request.cookies, REFRESH_COOKIE), fingerprintOf(request));
    clearAuthCookies(response, this.cookieSettings);
    return { ok: true };
  }

  @Get('me')
  @ApiOperation({ summary: 'The signed-in user, with server-resolved roles' })
  @ApiZodResponse(HttpStatus.OK, MeResponseDto, 'Current user')
  @ApiErrorResponses(HttpStatus.UNAUTHORIZED, HttpStatus.FORBIDDEN)
  async me(@CurrentUser() principal: Principal): Promise<MeResponse> {
    // The web app renders a persistent banner while impersonating, so it has to be
    // able to tell — an admin who forgets they are someone else is how support
    // tickets get "fixed" by acting as the wrong person.
    return {
      user: principal.user,
      impersonatedBy: await this.auth.describeImpersonator(principal.impersonatorId),
    };
  }

  @Roles('SUPER_ADMIN')
  @Post('impersonate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Issue a short-lived access token acting as another user',
    description:
      'Access token only — no refresh cookie, so the session cannot be extended beyond 15 minutes. Both identities are recorded on every subsequent audit entry.',
  })
  @ApiZodBody(ImpersonateRequestDto)
  @ApiErrorResponses(HttpStatus.FORBIDDEN, HttpStatus.NOT_FOUND)
  async impersonate(
    @Body() body: ImpersonateRequestDto,
    @CurrentUser() principal: Principal,
    @Req() request: Request,
  ): Promise<{ accessToken: string; expiresIn: number; tokenType: 'Bearer' }> {
    const { userId, reason } = body;
    const result = await this.auth.impersonate({
      adminId: principal.user.id,
      targetUserId: userId,
      reason,
      fingerprint: fingerprintOf(request),
    });
    return { accessToken: result.accessToken, expiresIn: result.expiresIn, tokenType: 'Bearer' };
  }
}
