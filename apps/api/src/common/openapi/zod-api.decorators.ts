/**
 * Swagger decorators that read the Zod schema instead of a parallel description.
 *
 * `@ApiBody({ type: SomeDto })` cannot work here, because a `createZodDto` class has
 * no decorated properties for the Swagger plugin to reflect over. These helpers
 * inline the JSON Schema that Zod itself emits, so the published contract and the
 * runtime validator cannot disagree.
 */
import { applyDecorators } from '@nestjs/common';
import { ApiBody, ApiResponse } from '@nestjs/swagger';

import { ERROR_CODES } from '../errors.js';
import { toOpenApiSchema } from '../validation/zod-dto.js';
import type { AnyZodDto } from '../validation/zod-dto.js';

export function ApiZodBody<TOutput, TInput>(
  dto: AnyZodDto<TOutput, TInput>,
): MethodDecorator & ClassDecorator {
  return applyDecorators(
    ApiBody({
      description: dto.openApiName,
      schema: toOpenApiSchema(dto.zodSchema, 'input'),
    }),
  );
}

export function ApiZodResponse<TOutput, TInput>(
  status: number,
  dto: AnyZodDto<TOutput, TInput>,
  description?: string,
): MethodDecorator & ClassDecorator {
  return applyDecorators(
    ApiResponse({
      status,
      description: description ?? dto.openApiName,
      schema: toOpenApiSchema(dto.zodSchema, 'output'),
    }),
  );
}

/** The one error envelope, documented once and reused on every route. */
export const ERROR_ENVELOPE_SCHEMA = {
  type: 'object',
  required: ['code', 'message'],
  properties: {
    code: { type: 'string', enum: [...ERROR_CODES] },
    message: { type: 'string' },
    details: { description: 'Structured context. Shape depends on `code`.' },
    requestId: { type: 'string', description: 'Matches the x-request-id response header.' },
  },
} as const;

export function ApiErrorResponses(...statuses: readonly number[]): MethodDecorator & ClassDecorator {
  return applyDecorators(
    ...statuses.map((status) =>
      ApiResponse({
        status,
        description: 'Error envelope',
        schema: ERROR_ENVELOPE_SCHEMA as unknown as Record<string, unknown>,
      }),
    ),
  );
}
