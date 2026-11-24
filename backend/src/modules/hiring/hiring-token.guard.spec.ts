import type { ExecutionContext } from '@nestjs/common';
import { type HttpException } from '@nestjs/common';
import type { Request } from 'express';
import { describe, expect, it } from 'vitest';
import { HiringTokenGuard, readHiringToken, type HiringRequest } from './hiring-token.guard.js';
import { createHiringKit } from './testing/kit.js';

const req = (headers: Record<string, string>): HiringRequest =>
  ({ headers }) as unknown as HiringRequest;
const ctx = (r: HiringRequest, type = 'http'): ExecutionContext =>
  ({
    getType: () => type,
    switchToHttp: () => ({ getRequest: () => r }),
  }) as unknown as ExecutionContext;

describe('readHiringToken', () => {
  it('reads Bearer or X-Hiring-Token, never the URL', () => {
    expect(readHiringToken(req({ authorization: 'Bearer abc' }) as unknown as Request)).toBe('abc');
    expect(readHiringToken(req({ 'x-hiring-token': 'xyz' }) as unknown as Request)).toBe('xyz');
    expect(readHiringToken(req({}) as unknown as Request)).toBeUndefined();
    expect(
      readHiringToken(req({ authorization: 'Basic abc' }) as unknown as Request),
    ).toBeUndefined();
    expect(
      readHiringToken({ headers: {}, query: { token: 'q' } } as unknown as Request),
    ).toBeUndefined();
  });
});

describe('HiringTokenGuard', () => {
  it('attaches the application for a good token (either header)', async () => {
    const kit = createHiringKit();
    const d = await kit.draft();
    const guard = new HiringTokenGuard(kit.applicant);
    for (const headers of [
      { authorization: `Bearer ${d.token}` },
      { 'x-hiring-token': d.token },
    ] as Record<string, string>[]) {
      const r = req(headers);
      expect(await guard.canActivate(ctx(r))).toBe(true);
      expect(r.hiringApplication?.id).toBe(d.record.id);
    }
  });

  it('answers the same 401 for missing, malformed and unknown tokens', async () => {
    const kit = createHiringKit();
    await kit.draft();
    const guard = new HiringTokenGuard(kit.applicant);
    for (const headers of [
      {},
      { 'x-hiring-token': 'short' },
      { 'x-hiring-token': 'A'.repeat(43) },
      { authorization: 'Bearer nope' },
    ] as Record<string, string>[]) {
      const err = (await guard
        .canActivate(ctx(req(headers)))
        .catch((e: unknown) => e)) as HttpException;
      expect(err.getStatus()).toBe(401);
      expect(err.getResponse()).toEqual({
        code: 'UNAUTHENTICATED',
        message: 'Missing or invalid application access token',
      });
    }
  });

  it('refuses non-http contexts', async () => {
    const kit = createHiringKit();
    expect(await new HiringTokenGuard(kit.applicant).canActivate(ctx(req({}), 'rpc'))).toBe(false);
  });
});
