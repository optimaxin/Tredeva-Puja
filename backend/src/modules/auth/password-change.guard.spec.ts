import type { ExecutionContext } from '@nestjs/common';
import { HttpException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import type { AuthUser } from './auth.types.js';
import { PasswordChangedGuard } from './password-change.guard.js';

const ctx = (user?: Partial<AuthUser>, type = 'http'): ExecutionContext =>
  ({
    getType: () => type,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  }) as unknown as ExecutionContext;

describe('PasswordChangedGuard', () => {
  const guard = new PasswordChangedGuard();

  it('lets a user with a normal password through', () => {
    expect(guard.canActivate(ctx({ mustChangePassword: false }))).toBe(true);
  });

  it('blocks a user whose temporary password is still in use with 403 PASSWORD_CHANGE_REQUIRED', () => {
    try {
      guard.canActivate(ctx({ mustChangePassword: true }));
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(HttpException);
      expect((e as HttpException).getStatus()).toBe(403);
      expect(((e as HttpException).getResponse() as { code: string }).code).toBe(
        'PASSWORD_CHANGE_REQUIRED',
      );
    }
  });

  it('does not block when there is no user row yet (the auth guard owns that case)', () => {
    expect(guard.canActivate(ctx(undefined))).toBe(true);
  });

  it('refuses non-http contexts', () => {
    expect(guard.canActivate(ctx({ mustChangePassword: false }, 'rpc'))).toBe(false);
  });
});
