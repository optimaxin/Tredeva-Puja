import 'reflect-metadata';
import { HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import type { AuthUser } from './auth.types.js';
import { RequirePermissions } from './decorators.js';
import { PermissionsGuard } from './permissions.guard.js';
import { httpContext } from './testing/http-context.js';

class Controller {
  @RequirePermissions('pandits.view', 'pandits.documents')
  both() {}
  @RequirePermissions('users.view')
  one() {}
  open() {}
}
@RequirePermissions('policies.manage')
class Guarded {
  inherited() {}
  @RequirePermissions('training.manage')
  override() {}
}

const user = (permissions: AuthUser['permissions']): AuthUser => ({
  id: 'u1',
  firebaseUid: 'fb1',
  roles: ['customer', 'staff'],
  permissions,
  phoneVerified: false,
  mustChangePassword: false,
});

const guard = new PermissionsGuard(new Reflector());
const run = (cls: new () => object, method: string, u?: AuthUser) =>
  guard.canActivate(
    httpContext({ user: u }, (cls.prototype as Record<string, () => void>)[method], cls),
  );

describe('PermissionsGuard', () => {
  it('lets a route without @RequirePermissions through', () => {
    expect(run(Controller, 'open', user([]))).toBe(true);
  });

  it('requires ALL listed permissions', () => {
    expect(run(Controller, 'both', user(['pandits.view', 'pandits.documents']))).toBe(true);
    expect(() => run(Controller, 'both', user(['pandits.view']))).toThrow(HttpException);
  });

  it('403s with the required list', () => {
    try {
      run(Controller, 'one', user([]));
      expect.unreachable();
    } catch (err) {
      const e = err as HttpException;
      expect(e.getStatus()).toBe(403);
      expect(e.getResponse()).toMatchObject({
        code: 'FORBIDDEN',
        details: { required: ['users.view'] },
      });
    }
  });

  it('denies when there is no application user', () => {
    expect(() => run(Controller, 'one', undefined)).toThrow(HttpException);
  });

  it('a handler decorator overrides the class one', () => {
    expect(run(Guarded, 'inherited', user(['policies.manage']))).toBe(true);
    expect(() => run(Guarded, 'inherited', user(['training.manage']))).toThrow();
    expect(run(Guarded, 'override', user(['training.manage']))).toBe(true);
    expect(() => run(Guarded, 'override', user(['policies.manage']))).toThrow();
  });
});
