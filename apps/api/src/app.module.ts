/**
 * The application's security posture, in one file.
 *
 * The four global bindings below are the reason a new controller is safe by default:
 * it is authenticated, its DTOs are validated, its errors come out in the one
 * envelope, and its `@Roles()` are enforced — without the author remembering to wire
 * any of it.
 */
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import type { IncomingMessage, ServerResponse } from 'node:http';

import { AdminModule } from './admin/admin.module.js';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { CsrfGuard } from './auth/guards/csrf.guard.js';
import { JwtAuthGuard } from './auth/guards/jwt-auth.guard.js';
import { RolesGuard } from './auth/guards/roles.guard.js';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import { ZodValidationPipe } from './common/validation/zod-validation.pipe.js';
import { AppConfigModule } from './config/config.module.js';
import { AppConfigService } from './config/config.service.js';
import { DirectoryModule } from './directory/directory.module.js';
import { HealthModule } from './health/health.module.js';
import { CelebrationsModule } from './celebrations/celebrations.module.js';
import { RecognitionsModule } from './recognitions/recognitions.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { JobsModule } from './jobs/jobs.module.js';
import { SettingsModule } from './settings/settings.module.js';
import { LdapSyncModule } from './sync/ldap-sync.module.js';
import { ProfilesModule } from './profiles/profiles.module.js';
import { RedemptionsModule } from './redemptions/redemptions.module.js';
import { RewardsModule } from './rewards/rewards.module.js';
import { ModerationModule } from './moderation/moderation.module.js';
import { SurveysModule } from './surveys/surveys.module.js';
import { SettlementModule } from './settlement/settlement.module.js';
import { VendorsModule } from './vendors/vendors.module.js';

/**
 * Whether the pretty log transport can be loaded at all.
 *
 * Resolved once, at module load, rather than asked at logger construction —
 * pino resolves the target in a worker thread and reports failure as an opaque
 * "unable to determine transport target", which is a poor way to learn that a
 * devDependency is missing.
 */
const PRETTY_AVAILABLE = ((): boolean => {
  try {
    createRequire(import.meta.url).resolve('pino-pretty');
    return true;
  } catch {
    return false;
  }
})();

@Module({
  imports: [
    AppConfigModule,

    /**
     * Structured logging with a request id on every line.
     *
     * The redaction list is not decoration. Without it, a Pino `req` serialisation
     * writes the Authorization header and the refresh cookie into the log on every
     * request — turning the log aggregator into a credential store that is far less
     * protected than the database.
     */
    LoggerModule.forRootAsync({
      imports: [AppConfigModule],
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        pinoHttp: {
          level: config.http.logLevel,
          // Honour an upstream request id so a trace spans the proxy and the API.
          genReqId: (req: IncomingMessage, res: ServerResponse): string => {
            const header = req.headers['x-request-id'];
            const existing = Array.isArray(header) ? header[0] : header;
            const id = existing !== undefined && existing.length > 0 ? existing : randomUUID();
            res.setHeader('x-request-id', id);
            return id;
          },
          redact: {
            paths: [
              'req.headers.authorization',
              'req.headers.cookie',
              'req.headers["x-csrf-token"]',
              'res.headers["set-cookie"]',
              'req.body.password',
              '*.password',
              '*.bindPassword',
              'LDAP_BIND_PASSWORD',
            ],
            censor: '[redacted]',
          },
          /*
           * Health probes fire every few seconds and drown everything else.
           *
           * The path is `/v1/health`, NOT `/health`. `setGlobalPrefix` excludes
           * these two routes from the `api` prefix but URI versioning still
           * applies, so the version segment stays — which Nest's own route log
           * does not show, because it prints the path before versioning is
           * applied. Matched against the wrong string this filter silently did
           * nothing, and three probes per pod every five to twenty seconds were
           * logged forever.
           */
          autoLogging: {
            ignore: (req: IncomingMessage) =>
              req.url === '/v1/health' || req.url === '/v1/health/live',
          },
          // Spread rather than assigning `undefined`: the repo builds with
          // `exactOptionalPropertyTypes: true`, under which an optional property
          // set to undefined is NOT the same as an absent one, and pino's types
          // reject it. In production the key must simply not exist, so logs stay
          // machine-readable JSON with no pretty-printer in the hot path.
          /*
           * ...and only when `pino-pretty` is actually installed.
           *
           * It is a devDependency named as a TRANSPORT STRING rather than
           * imported, so nothing static can see the reference — not tsc, not
           * eslint, not the import scan in check-runtime.mjs. In the production
           * image the package is absent, and the NODE_ENV check above is the
           * only thing standing between that and pino throwing "unable to
           * determine transport target for pino-pretty" during module
           * construction, before a single line is logged.
           *
           * That made the production image impossible to run in any other mode
           * — a debugging session, a staging namespace that forgot the
           * variable — and the error names a package nobody put there on
           * purpose. Pretty output is a developer convenience; its absence
           * should mean JSON logs, not a container that will not start.
           */
          ...(config.isProduction || !PRETTY_AVAILABLE
            ? {}
            : {
                transport: {
                  target: 'pino-pretty',
                  options: { singleLine: true, translateTime: 'HH:MM:ss' },
                },
              }),
        },
      }),
    }),

    PrismaModule,
    CelebrationsModule,
    RecognitionsModule,
    ProfilesModule,
    RedemptionsModule,
    RewardsModule,
    ModerationModule,
    SurveysModule,
    VendorsModule,
    SettlementModule,
    SettingsModule,
    AuditModule,
    JobsModule,

    DirectoryModule,
    AuthModule,
    LdapSyncModule,
    AdminModule,
    HealthModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_PIPE, useClass: ZodValidationPipe },
    // Order matters: authenticate, then CSRF-check cookie routes, then authorize.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
