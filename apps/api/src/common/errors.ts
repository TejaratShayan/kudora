/**
 * One error envelope for the entire API: `{ code, message, details }`.
 *
 * `code` is the stable, machine-readable contract. `message` is for humans and may
 * change freely; clients must never branch on it. `details` is structured context —
 * field-level validation issues, the offending value, a retry-after — and is
 * omitted rather than sent as null when there is nothing to add.
 */
import { HttpException, HttpStatus } from '@nestjs/common';

export const ERROR_CODES = [
  'VALIDATION_FAILED',
  'UNAUTHENTICATED',
  'INVALID_CREDENTIALS',
  'ACCOUNT_DISABLED',
  'ACCOUNT_UNKNOWN',
  'TOKEN_EXPIRED',
  'TOKEN_INVALID',
  'TOKEN_REPLAYED',
  'CSRF_FAILED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'RATE_LIMITED',
  'DIRECTORY_UNAVAILABLE',
  'FEATURE_DISABLED',
  'DEPENDENCY_UNAVAILABLE',
  'INTERNAL_ERROR',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ErrorEnvelope {
  readonly code: ErrorCode;
  readonly message: string;
  readonly details?: unknown;
  /** Echoed from the Pino request id so a user-reported error maps to a log line. */
  readonly requestId?: string;
}

const DEFAULT_STATUS: Record<ErrorCode, HttpStatus> = {
  VALIDATION_FAILED: HttpStatus.BAD_REQUEST,
  UNAUTHENTICATED: HttpStatus.UNAUTHORIZED,
  INVALID_CREDENTIALS: HttpStatus.UNAUTHORIZED,
  ACCOUNT_DISABLED: HttpStatus.FORBIDDEN,
  ACCOUNT_UNKNOWN: HttpStatus.UNAUTHORIZED,
  TOKEN_EXPIRED: HttpStatus.UNAUTHORIZED,
  TOKEN_INVALID: HttpStatus.UNAUTHORIZED,
  TOKEN_REPLAYED: HttpStatus.UNAUTHORIZED,
  CSRF_FAILED: HttpStatus.FORBIDDEN,
  FORBIDDEN: HttpStatus.FORBIDDEN,
  NOT_FOUND: HttpStatus.NOT_FOUND,
  CONFLICT: HttpStatus.CONFLICT,
  RATE_LIMITED: HttpStatus.TOO_MANY_REQUESTS,
  DIRECTORY_UNAVAILABLE: HttpStatus.SERVICE_UNAVAILABLE,
  FEATURE_DISABLED: HttpStatus.NOT_FOUND,
  DEPENDENCY_UNAVAILABLE: HttpStatus.SERVICE_UNAVAILABLE,
  INTERNAL_ERROR: HttpStatus.INTERNAL_SERVER_ERROR,
};

/**
 * The only exception type application code should throw.
 *
 * Note FEATURE_DISABLED maps to 404, not 403: a disabled feature should be
 * indistinguishable from one that was never built. The dev-auth-bypass route in
 * particular must not announce its own existence in a hardened environment.
 */
export class AppException extends HttpException {
  readonly code: ErrorCode;
  readonly details: unknown;

  constructor(code: ErrorCode, message: string, details?: unknown, status?: HttpStatus) {
    const envelope: ErrorEnvelope =
      details === undefined ? { code, message } : { code, message, details };
    super(envelope, status ?? DEFAULT_STATUS[code]);
    this.code = code;
    this.details = details;
  }
}

export const isErrorCode = (value: unknown): value is ErrorCode =>
  typeof value === 'string' && (ERROR_CODES as readonly string[]).includes(value);

/** Maps a bare HTTP status onto the closest stable code. */
export function codeForStatus(status: number): ErrorCode {
  switch (status) {
    case HttpStatus.BAD_REQUEST:
      return 'VALIDATION_FAILED';
    case HttpStatus.UNAUTHORIZED:
      return 'UNAUTHENTICATED';
    case HttpStatus.FORBIDDEN:
      return 'FORBIDDEN';
    case HttpStatus.NOT_FOUND:
      return 'NOT_FOUND';
    case HttpStatus.CONFLICT:
      return 'CONFLICT';
    case HttpStatus.TOO_MANY_REQUESTS:
      return 'RATE_LIMITED';
    case HttpStatus.SERVICE_UNAVAILABLE:
      return 'DEPENDENCY_UNAVAILABLE';
    default:
      return status >= 500 ? 'INTERNAL_ERROR' : 'VALIDATION_FAILED';
  }
}
