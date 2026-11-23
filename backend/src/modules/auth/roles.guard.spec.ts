// Handler references are only used as @Roles metadata lookups, never called unbound.

import { HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '../../db/schema/enums.js';
import { Roles } from './decorators.js';
import { RolesGuard } from './roles.guard.js';
import { httpContext } from './testing/http-context.js';

class Controller {
  @Roles('admin', 'super_admin')
  adminOnly() {}
  @Roles('super_admin')
  superOnly() {}
  open() {}
}
@Roles('pandit')
class PanditClass {
  handler() {}
}

const guard = new RolesGuard(new Reflector());
const as = (roles: Role[] | null) =>
  roles ? { user: { id: 'u', firebaseUid: 'f', roles, phoneVerified: false } } : {};

describe('RolesGuard', () => {
  it('allows handlers without @Roles for any request', () => {
    expect(guard.canActivate(httpContext(as(['customer']), Controller.prototype.open))).toBe(true);
    expect(guard.canActivate(httpContext(as(null), Controller.prototype.open))).toBe(true);
  });

  it('requires at least one of the listed roles', () => {
    const ctx = (roles: Role[]) => httpContext(as(roles), Controller.prototype.adminOnly);
    expect(guard.canActivate(ctx(['admin']))).toBe(true);
    expect(guard.canActivate(ctx(['customer', 'super_admin']))).toBe(true);
  });

  it('throws 403 FORBIDDEN for a customer or a missing user', () => {
    for (const req of [as(['customer']), as(['pandit', 'temple_admin']), as(null)]) {
      try {
        guard.canActivate(httpContext(req, Controller.prototype.adminOnly));
        expect.unreachable();
      } catch (e) {
        expect((e as HttpException).getStatus()).toBe(403);
        expect(((e as HttpException).getResponse() as { code: string }).code).toBe('FORBIDDEN');
      }
    }
  });

  it('does not treat admin as super_admin', () => {
    expect(() =>
      guard.canActivate(httpContext(as(['admin']), Controller.prototype.superOnly)),
    ).toThrow(HttpException);
  });

  it('honours class-level @Roles', () => {
    const ctx = (roles: Role[]) =>
      httpContext(as(roles), PanditClass.prototype.handler, PanditClass);
    expect(guard.canActivate(ctx(['pandit']))).toBe(true);
    expect(() => guard.canActivate(ctx(['customer']))).toThrow(HttpException);
  });
});
