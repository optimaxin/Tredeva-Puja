import 'reflect-metadata';
import { PhoneVerifiedGuard, RequirePhoneVerified } from './phone-verified.guard.js';
import { httpContext } from './testing/http-context.js';
import type { AuthUser } from './auth.types.js';

const user = (phoneVerified: boolean): AuthUser => ({
  id: 'u1',
  firebaseUid: 'fb1',
  roles: ['customer'],
  permissions: [],
  phoneVerified,
  mustChangePassword: false,
});

const denied = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    const ex = e as { getStatus(): number; getResponse(): { code: string; message: string } };
    return { status: ex.getStatus(), ...ex.getResponse() };
  }
  throw new Error('expected the guard to throw');
};

describe('PhoneVerifiedGuard', () => {
  const guard = new PhoneVerifiedGuard();

  it('lets a verified user through', () => {
    expect(guard.canActivate(httpContext({ user: user(true) }))).toBe(true);
  });

  it('403 PHONE_NOT_VERIFIED for an unverified user', () => {
    expect(denied(() => guard.canActivate(httpContext({ user: user(false) })))).toEqual({
      status: 403,
      code: 'PHONE_NOT_VERIFIED',
      message: 'Verify your phone number to book a puja',
    });
  });

  it('403 PHONE_NOT_VERIFIED when req.user is missing (token valid, no profile yet)', () => {
    expect(denied(() => guard.canActivate(httpContext({ firebaseToken: { uid: 'x' } }))).code).toBe(
      'PHONE_NOT_VERIFIED',
    );
  });

  it('ignores the token: only the database-backed req.user.phoneVerified counts', () => {
    const req = { user: user(false), firebaseToken: { uid: 'x', phoneVerified: true } };
    expect(denied(() => guard.canActivate(httpContext(req))).code).toBe('PHONE_NOT_VERIFIED');
  });

  it('refuses non-http contexts', () => {
    const ctx = { getType: () => 'rpc' } as never;
    expect(guard.canActivate(ctx)).toBe(false);
  });
});

describe('@RequirePhoneVerified()', () => {
  it('registers PhoneVerifiedGuard on a method', () => {
    class C {
      @RequirePhoneVerified()
      book() {}
    }
    const guards = Reflect.getMetadata('__guards__', C.prototype.book) as unknown[];
    expect(guards).toEqual([PhoneVerifiedGuard]);
  });

  it('registers PhoneVerifiedGuard on a controller class', () => {
    @RequirePhoneVerified()
    class C {}
    expect(Reflect.getMetadata('__guards__', C)).toEqual([PhoneVerifiedGuard]);
  });
});
