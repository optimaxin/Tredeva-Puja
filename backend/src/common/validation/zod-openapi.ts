import { ApiBody, ApiOkResponse, ApiCreatedResponse } from '@nestjs/swagger';
import { z } from 'zod';

type Json = Record<string, unknown>;

/** JSON Schema (OpenAPI-compatible subset) for a zod schema, so the generated client has real types. */
export function toOpenApiSchema(schema: z.ZodType, io: 'input' | 'output' = 'input'): Json {
  const json = z.toJSONSchema(schema, {
    io,
    unrepresentable: 'any',
    target: 'draft-7',
  }) as Json;
  delete json.$schema;
  return json;
}

export const ZodBody = (schema: z.ZodType) => ApiBody({ schema: toOpenApiSchema(schema, 'input') });
export const ZodOk = (schema: z.ZodType, description?: string) =>
  ApiOkResponse({ schema: toOpenApiSchema(schema, 'output'), description });
export const ZodCreated = (schema: z.ZodType, description?: string) =>
  ApiCreatedResponse({ schema: toOpenApiSchema(schema, 'output'), description });
