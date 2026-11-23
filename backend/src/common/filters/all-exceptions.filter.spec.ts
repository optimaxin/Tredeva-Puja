import {
  type ArgumentsHost,
  BadRequestException,
  ConflictException,
  HttpException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { z } from 'zod';
import { AllExceptionsFilter, normalizeException } from './all-exceptions.filter.js';

function run(exception: unknown) {
  const filter = new AllExceptionsFilter();
  let status = 0;
  let body: unknown;
  const res = {
    headersSent: false,
    status(code: number) {
      status = code;
      return this;
    },
    json(payload: unknown) {
      body = payload;
    },
  };
  const req = { id: 'req-1', method: 'GET', originalUrl: '/x', headers: {} };
  const host = {
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
  } as unknown as ArgumentsHost;
  filter.catch(exception, host);
  return { status, body };
}

describe('AllExceptionsFilter', () => {
  beforeAll(() => Logger.overrideLogger(false));
  it('maps HttpExceptions to the standard envelope with the request id', () => {
    const { status, body } = run(new NotFoundException('Cannot GET /x'));
    expect(status).toBe(404);
    expect(body).toEqual({
      error: { code: 'NOT_FOUND', message: 'Cannot GET /x', requestId: 'req-1' },
    });
  });

  it('honours a custom code and details', () => {
    const { status, body } = run(
      new ConflictException({ code: 'SLOT_TAKEN', message: 'Slot taken', details: { slot: 3 } }),
    );
    expect(status).toBe(409);
    expect(body).toEqual({
      error: {
        code: 'SLOT_TAKEN',
        message: 'Slot taken',
        requestId: 'req-1',
        details: { slot: 3 },
      },
    });
  });

  it('turns array messages into a validation error with details', () => {
    const { status, body } = run(new BadRequestException(['a must be a string', 'b is required']));
    expect(status).toBe(400);
    expect(body).toMatchObject({
      error: {
        code: 'BAD_REQUEST',
        message: 'Validation failed',
        details: ['a must be a string', 'b is required'],
      },
    });
  });

  it('maps ZodError to 400 VALIDATION_FAILED with per-path details', () => {
    const result = z.object({ name: z.string() }).safeParse({});
    const { status, body } = run(result.error);
    expect(status).toBe(400);
    expect(body).toMatchObject({
      error: { code: 'VALIDATION_FAILED', details: [{ path: 'name' }] },
    });
  });

  it('never leaks internal error messages on unknown errors', () => {
    const { status, body } = run(new Error('connection string postgres://secret@db'));
    expect(status).toBe(500);
    expect(body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error', requestId: 'req-1' },
    });
  });

  it('maps library errors that carry a 4xx status (e.g. body-parser 413)', () => {
    const err = Object.assign(new Error('too large'), { status: 413 });
    expect(normalizeException(err)).toMatchObject({ status: 413, code: 'PAYLOAD_TOO_LARGE' });
  });

  it('derives a code for arbitrary HttpException statuses', () => {
    expect(normalizeException(new HttpException('x', 429))).toMatchObject({
      status: 429,
      code: 'TOO_MANY_REQUESTS',
    });
    expect(normalizeException(new HttpException('x', 418))).toMatchObject({ code: 'ERROR' });
  });
});
