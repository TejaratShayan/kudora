/**
 * Turns everything thrown anywhere in the API into the one error envelope.
 *
 * Two rules it exists to enforce:
 *   1. A client never sees a stack trace, a SQL fragment, or a Prisma error code.
 *      Those go to the log with the request id; the client gets a stable `code`.
 *   2. There is no second error shape. Validation failures, 404s and unhandled
 *      bugs all arrive as `{ code, message, details? }`, so a client needs exactly
 *      one error branch.
 */
import { Catch, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ZodError } from 'zod';

import { AppException, codeForStatus, isErrorCode } from '../errors.js';
import type { ErrorCode, ErrorEnvelope } from '../errors.js';

interface PrismaLikeError {
  readonly code: string;
  readonly meta?: Record<string, unknown>;
}

const isPrismaError = (e: unknown): e is PrismaLikeError =>
  typeof e === 'object' &&
  e !== null &&
  'code' in e &&
  typeof (e).code === 'string' &&
  /^P\d{4}$/.test((e as { code: string }).code);

/** Prisma's known request errors, translated without leaking the model layer. */
function fromPrisma(error: PrismaLikeError): { code: ErrorCode; message: string; status: HttpStatus } {
  switch (error.code) {
    case 'P2002':
      return { code: 'CONFLICT', message: 'That value already exists.', status: HttpStatus.CONFLICT };
    case 'P2025':
      return { code: 'NOT_FOUND', message: 'Not found.', status: HttpStatus.NOT_FOUND };
    case 'P2003':
      return { code: 'CONFLICT', message: 'Referenced record does not exist.', status: HttpStatus.CONFLICT };
    default:
      return {
        code: 'INTERNAL_ERROR',
        message: 'Something went wrong.',
        status: HttpStatus.INTERNAL_SERVER_ERROR,
      };
  }
}

/**
 * A validation failure as DATA, not only as a sentence.
 *
 * `message` is English prose written in the schema, so a Persian client cannot
 * show it and previously fell back to the generic "the server will not accept
 * this" — losing the one useful fact, which is that the limit is three labels.
 *
 * `code` is zod's own machine name (`too_big`, `too_small`, `invalid_type`) and
 * the bound is on the issue too. Forwarded together, a client has the field, the
 * rule and the number, and can write the sentence in whatever language it is
 * speaking. The prose stays for anyone reading the API directly.
 */
function zodDetails(error: ZodError): unknown {
  return {
    issues: error.issues.map((issue) => {
      const bound =
        'maximum' in issue && typeof issue.maximum === 'number'
          ? issue.maximum
          : 'minimum' in issue && typeof issue.minimum === 'number'
            ? issue.minimum
            : undefined;

      return {
        path: issue.path.map((p) => String(p)).join('.'),
        code: issue.code,
        message: issue.message,
        ...(bound === undefined ? {} : { limit: bound }),
      };
    }),
  };
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();
    // pino-http attaches the generated id; the type is not in Express's Request.
    const requestId = (request as Request & { id?: string }).id;

    let status: number = HttpStatus.INTERNAL_SERVER_ERROR;
    let code: ErrorCode = 'INTERNAL_ERROR';
    let message = 'Something went wrong.';
    let details: unknown;

    if (exception instanceof AppException) {
      status = exception.getStatus();
      code = exception.code;
      message = exception.message;
      details = exception.details;
    } else if (exception instanceof ZodError) {
      status = HttpStatus.BAD_REQUEST;
      code = 'VALIDATION_FAILED';
      message = 'The request body did not validate.';
      details = zodDetails(exception);
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body: unknown = exception.getResponse();
      code = codeForStatus(status);
      message = exception.message;
      if (typeof body === 'object' && body !== null) {
        const record = body as Record<string, unknown>;
        if (isErrorCode(record.code)) code = record.code;
        if (typeof record.message === 'string') message = record.message;
        if (record.details !== undefined) details = record.details;
      }
    } else if (isPrismaError(exception)) {
      const mapped = fromPrisma(exception);
      status = mapped.status;
      code = mapped.code;
      message = mapped.message;
    }

    // 5xx is a bug or an outage: log the whole thing. 4xx is the client's problem
    // and logging every one of them at error level makes the log useless.
    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(
        { err: exception, requestId, path: request.url, method: request.method },
        'Unhandled exception',
      );
      /*
       * And whatever it said, the client is told nothing.
       *
       * The branches above copy `message` off any HttpException, which is right
       * for the 4xx ones — those messages are written for the person who made
       * the request. A 5xx message is written for us: a driver error, a pool
       * timeout, a connection string. Rule 1 at the top of this file survives
       * only if it is enforced HERE rather than trusted at every throw site,
       * including the ones in the framework and its dependencies.
       *
       * `details` goes too, for the same reason.
       */
      message = 'Something went wrong.';
      details = undefined;
    } else {
      this.logger.debug({ code, requestId, path: request.url, status }, 'Request rejected');
    }

    const envelope: ErrorEnvelope = {
      code,
      message,
      ...(details === undefined ? {} : { details }),
      ...(requestId === undefined ? {} : { requestId }),
    };

    response.status(status).json(envelope);
  }
}
