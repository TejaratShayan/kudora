/**
 * Zod schema -> Nest DTO, in one direction only.
 *
 * The house rule is "never redeclare a DTO". Nest's usual answer (a class with
 * class-validator decorators, plus a Zod schema for the shared package, plus a
 * TypeScript interface for the client) is three declarations of the same shape that
 * drift apart silently. Here the Zod schema is the single declaration: the runtime
 * validator, the TypeScript type and the OpenAPI schema are all derived from it.
 *
 * `createZodDto` produces a class only because Nest's pipe pipeline dispatches on
 * the parameter's design-time type. The class is never instantiated.
 */
import { z } from 'zod';

export interface ZodDtoClass<TOutput = unknown, TInput = TOutput> {
  new (): TOutput;
  readonly zodSchema: z.ZodType<TOutput, TInput>;
  readonly openApiName: string;
}

/**
 * The static side only. Decorators need the schema and the name, not the instance
 * type. Generic in both directions so a DTO of any concrete payload type matches
 * without a cast — `z.ZodType` defaults to `unknown` in both positions, and Zod's
 * variance is strict enough that a non-generic version would reject every real DTO.
 */
export interface AnyZodDto<TOutput = unknown, TInput = unknown> {
  readonly zodSchema: z.ZodType<TOutput, TInput>;
  readonly openApiName: string;
}

/**
 * @param name  Component name in the OpenAPI document. Must be unique.
 * @param schema The one and only declaration of this payload's shape.
 */
export function createZodDto<TOutput, TInput>(
  name: string,
  schema: z.ZodType<TOutput, TInput>,
): ZodDtoClass<TOutput, TInput> {
  class Dto {
    static readonly zodSchema = schema;
    static readonly openApiName = name;
  }
  Object.defineProperty(Dto, 'name', { value: name });
  return Dto as unknown as ZodDtoClass<TOutput, TInput>;
}

export function isZodDto(value: unknown): value is ZodDtoClass {
  return (
    typeof value === 'function' &&
    'zodSchema' in value &&
    (value as { zodSchema: unknown }).zodSchema instanceof z.ZodType
  );
}

/**
 * OpenAPI 3.1 is a superset of JSON Schema 2020-12, so Zod's own emitter is exact
 * and there is no hand-maintained second description of the same payload.
 */
export function toOpenApiSchema<TOutput, TInput>(
  schema: z.ZodType<TOutput, TInput>,
  io: 'input' | 'output',
): Record<string, unknown> {
  return z.toJSONSchema(schema, {
    target: 'draft-2020-12',
    io,
    // A payload we cannot express in JSON Schema should degrade to `{}` in the
    // docs rather than crash document generation at boot.
    unrepresentable: 'any',
  }) as Record<string, unknown>;
}
