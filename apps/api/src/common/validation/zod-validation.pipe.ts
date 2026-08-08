/**
 * The global validation pipe.
 *
 * Registered app-wide, so a controller cannot forget it. It validates any argument
 * whose declared type is a `createZodDto` class and passes everything else through
 * untouched — which means adding validation to a route is a matter of declaring the
 * DTO, and there is no route where the body reaches a service unvalidated.
 *
 * It returns the PARSED value, not the raw one, so downstream code receives coerced
 * and stripped data: unknown properties are dropped by Zod's default object
 * behaviour rather than quietly forwarded into a Prisma `data` object.
 */
import { Injectable } from '@nestjs/common';
import type { ArgumentMetadata, PipeTransform } from '@nestjs/common';
import { ZodError } from 'zod';

import { AppException } from '../errors.js';
import { isZodDto } from './zod-dto.js';

@Injectable()
export class ZodValidationPipe implements PipeTransform {
  transform(value: unknown, metadata: ArgumentMetadata): unknown {
    const { metatype } = metadata;
    if (!isZodDto(metatype)) return value;

    try {
      return metatype.zodSchema.parse(value);
    } catch (error) {
      if (error instanceof ZodError) {
        throw new AppException(
          'VALIDATION_FAILED',
          `The ${metadata.type} did not validate.`,
          error.issues.map((issue) => ({
            path: issue.path.map((p) => String(p)).join('.'),
            code: issue.code,
            message: issue.message,
          })),
        );
      }
      throw error;
    }
  }
}
