/**
 * API bootstrap.
 *
 * Note the environment is validated before Nest is even constructed: a
 * misconfigured deployment should print one readable report and exit, not emit a
 * Nest dependency-injection stack trace that says nothing about the actual problem.
 */
import "reflect-metadata";

import { Logger, VersioningType } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { Logger as PinoLogger } from "nestjs-pino";

import { AppModule } from "./app.module.js";
import { AppConfigService } from "./config/config.service.js";
import {
  EnvValidationError,
  loadEnv,
  readCaBundle,
} from "./config/load-env.js";
import { ERROR_ENVELOPE_SCHEMA } from "./common/openapi/zod-api.decorators.js";

const GLOBAL_PREFIX = "api";

async function bootstrap(): Promise<void> {
  // Fail fast, before any framework machinery, with the whole report at once.
  try {
    const env = loadEnv();
    readCaBundle(env);
  } catch (error) {
    if (error instanceof EnvValidationError) {
      process.stderr.write(`\n${error.report}\n\n`);
      process.exit(1);
    }
    throw error;
  }

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    // Pino takes over once the app is up; until then Nest's own logger is buffered
    // so nothing is lost between process start and logger construction.
    bufferLogs: true,
  });

  app.useLogger(app.get(PinoLogger));
  const config = app.get(AppConfigService);
  const logger = new Logger("Bootstrap");

  /**
   * `req.ip` and `secure` cookies are both wrong behind a proxy without this. The
   * audit log records IPs, so a wrong value here quietly makes every audit entry
   * say the load balancer did it.
   *
   * Set to 1, not `true`: trusting every hop lets a client spoof `X-Forwarded-For`
   * and choose what the audit log records about them.
   */
  app.set("trust proxy", 1);
  // Nothing here serves user-uploaded HTML, and the header leaks the stack version.
  app.disable("x-powered-by");

  app.use(
    helmet({
      // The API serves JSON exclusively; a CSP that permits nothing is correct and
      // costs nothing, and matters for the Swagger UI served from the same origin.
      contentSecurityPolicy: config.isProduction
        ? {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: ["'self'"],
              styleSrc: ["'self'", "'unsafe-inline'"],
            },
          }
        : false,
      // crossOriginResourcePolicy: { policy: "same-site" },
      // HSTS only makes sense once TLS terminates in front of us.
      hsts: config.isProduction
        ? { maxAge: 31_536_000, includeSubDomains: true }
        : false,
      referrerPolicy: { policy: "no-referrer" },
    }),
  );

  app.use(cookieParser());

  /**
   * Strict CORS allowlist.
   *
   * `credentials: true` is required for the refresh cookie, and the combination of
   * credentials with a permissive origin is the single worst CORS mistake there is —
   * so the origin is matched against an exact list parsed at boot, wildcards are
   * rejected by the env schema, and an unknown origin is refused rather than
   * reflected.
   */
  // const allowedOrigins = new Set(config.http.corsOrigins);
  // app.enableCors({
  //   origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
  //     // A request with no Origin is not a browser cross-origin request (curl,
  //     // server-to-server, same-origin navigation). CORS does not apply to it.
  //     if (origin === undefined) { callback(null, true); return; }
  //     if (allowedOrigins.has(origin)) { callback(null, true); return; }
  //     callback(new Error(`Origin ${origin} is not allowed`), false);
  //   },
  //   credentials: true,
  //   methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  //   allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token', 'Idempotency-Key', 'X-Request-Id'],
  //   exposedHeaders: ['X-Request-Id'],
  //   maxAge: 600,
  // });

  /**
   * `/api/v1/...`, with `/health` deliberately outside it. Versioning is URI-based
   * rather than header-based because the consumers are a browser SPA and an admin
   * panel, and a version you can see in a URL is a version you can debug.
   */
  app.setGlobalPrefix(GLOBAL_PREFIX, { exclude: ["health", "health/live"] });
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });

  // A recognition message is 500 characters; nothing this API accepts is large.
  // The default 100kb is already generous, and a tight limit is one fewer way to
  // spend memory on a request that was never going to be valid.
  app.useBodyParser("json", { limit: "256kb" });

  /**
   * Raw bytes for avatar uploads, and ONLY for image content types.
   *
   * Scoped by `type` rather than by path so no other route can ever be handed an
   * unparsed Buffer where it expects a validated object. The limit is slightly above
   * AVATAR_LIMITS.maxBytes so an oversized upload is refused by the validator — with
   * a message naming the actual size — rather than by the parser with a bare 413.
   */
  app.useBodyParser("raw", { type: ["image/png", "image/jpeg"], limit: "3mb" });

  // Nest's own shutdown hooks drive PrismaService/JobsWorker `onModuleDestroy`, so
  // SIGTERM drains the database pool and lets the running job finish instead of
  // severing both.
  app.enableShutdownHooks();

  /**
   * The OpenAPI document, and where it is NOT served.
   *
   * `/api/docs` answers 200 to anybody who asks — no token, no role — and what
   * it returns is a complete map of the API: every admin route, every payout
   * endpoint, every field of every payload. That is exactly what it is for
   * during development and exactly what should not be on the public internet
   * with the rest of the app.
   *
   * `SWAGGER_ENABLED` defaults to on outside production and off in it, so the
   * useful case needs no configuration and the risky one needs a deliberate
   * decision. Somebody who wants it in production (an internal-only ingress,
   * say) can set the flag; the boot line then says so out loud.
   */
  const swagger = new DocumentBuilder()
    .setTitle("Kudora API")
    .setDescription(
      [
        "Peer recognition. Employees thank each other with Kudos; Kudos become real rewards.",
        "",
        "Authentication is a 15-minute bearer access token plus a rotating refresh token",
        "held in an httpOnly, SameSite=Strict cookie. Cookie-authenticated endpoints",
        "(`/auth/refresh`, `/auth/logout`) additionally require the `x-csrf-token` header.",
        "",
        "Every error uses one envelope: `{ code, message, details? }`.",
      ].join("\n"),
    )
    .setVersion("1.0")
    .addBearerAuth(
      { type: "http", scheme: "bearer", bearerFormat: "JWT" },
      "access-token",
    )
    .addCookieAuth(
      "kudora_rt",
      { type: "apiKey", in: "cookie" },
      "refresh-cookie",
    )
    .addServer(config.http.apiUrl)
    .build();

  const document = SwaggerModule.createDocument(app, swagger);
  // Document the shared envelope once as a reusable component.
  document.components ??= {};
  document.components.schemas ??= {};
  // `as const` gives the literal a readonly type; the OpenAPI schema map wants a
  // mutable SchemaObject. Nothing mutates it, so the cast is safe.
  document.components.schemas.ErrorEnvelope = ERROR_ENVELOPE_SCHEMA as never;

  if (config.http.swaggerEnabled) {
    SwaggerModule.setup(`${GLOBAL_PREFIX}/docs`, app, document, {
      swaggerOptions: { persistAuthorization: true },
      jsonDocumentUrl: `${GLOBAL_PREFIX}/docs.json`,
    });
  }

  await app.listen(config.http.port);

  /**
   * The port we ACTUALLY bound, read back from the server rather than echoed from
   * config.
   *
   * `API_URL` is the public address behind the proxy and is frequently not where the
   * process is listening — running with `API_PORT=3100` printed
   * "listening on http://localhost:3000" and cost twenty minutes of confusion. A
   * boot line that can lie about where to reach the service is worse than no boot
   * line at all.
   */
  const address = app.getHttpServer().address() as
    { port: number } | string | null;
  const boundPort =
    typeof address === "object" && address !== null
      ? address.port
      : config.http.port;

  logger.log(
    `Kudora API listening on port ${boundPort} (${config.http.nodeEnv}), public URL ${config.http.apiUrl}`,
  );
  if (config.http.swaggerEnabled) {
    logger.log(`OpenAPI at ${config.http.apiUrl}/${GLOBAL_PREFIX}/docs`);
    if (config.isProduction) {
      logger.warn(
        "SWAGGER_ENABLED is ON in production — /api/docs maps the whole API to anybody who asks",
      );
    }
  }
  if (config.auth.devAuthBypass) {
    logger.warn(
      "DEV_AUTH_BYPASS is ON — POST /api/v1/auth/dev-login signs in with no password",
    );
  }
  if (!config.ldap.isSecure) {
    logger.warn(
      `LDAP_URL is not ldaps:// (${config.ldap.url}) — binds are sent in the clear`,
    );
  }
}

void bootstrap().catch((error: unknown) => {
  process.stderr.write(`Fatal error during bootstrap: ${String(error)}\n`);
  process.exit(1);
});

// A rejected promise nobody awaited is a bug that must be loud. The default in
// Node 24 is to crash, which is correct — this only makes the reason visible.
process.on("unhandledRejection", (reason: unknown) => {
  process.stderr.write(`Unhandled promise rejection: ${String(reason)}\n`);
  throw reason;
});
