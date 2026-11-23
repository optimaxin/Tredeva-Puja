import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { toOpenApiSchema } from './zod-openapi.js';
import { ZodValidationPipe } from './zod-validation.pipe.js';

const schema = z.strictObject({ name: z.string().trim().min(1).max(5), age: z.number().int() });

describe('ZodValidationPipe', () => {
  const pipe = new ZodValidationPipe(schema);

  it('returns the parsed (trimmed, typed) value', () => {
    expect(pipe.transform({ name: '  ab ', age: 3 })).toEqual({ name: 'ab', age: 3 });
  });

  it('throws 400 VALIDATION_ERROR with per-field details', () => {
    try {
      pipe.transform({ name: '', age: 'x', extra: 1 });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(BadRequestException);
      const body = (e as BadRequestException).getResponse() as {
        code: string;
        details: Array<{ path: string; message: string }>;
      };
      expect(body.code).toBe('VALIDATION_ERROR');
      expect(body.details.map((d) => d.path).sort()).toEqual(['', 'age', 'name']);
    }
  });
});

describe('toOpenApiSchema', () => {
  it('emits JSON schema without the $schema key', () => {
    const out = toOpenApiSchema(schema);
    expect(out.$schema).toBeUndefined();
    expect(out.type).toBe('object');
    expect(out.additionalProperties).toBe(false);
  });
});
