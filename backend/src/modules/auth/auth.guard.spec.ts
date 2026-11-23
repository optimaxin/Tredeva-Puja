import { HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard, type AuthUserDirectory } from './auth.guard.js';
import type { AuthenticatedRequest, AuthUser } from './auth.types.js';
import { Public } from './decorators.js';
import { FakeTokenVerifier } from './testing/fake-token-verifier.js';
import { httpContext } from './testing/http-context.js';
import { TokenVerificationError } from './token-verifier.js';

class PrivateController {
  handler() {}
}
class OpenController {
  @Public()
  handler() {}
}
@Public()
class OpenClass {
  handler() {}
}

const user: AuthUser = {
  id: 'u1',
  firebaseUid: 'fb1',
  roles: ['customer'],
  permissions: [],
  phoneVerified: false,
  mustChangePassword: false,
};

function setup() {
  const verifier = new FakeTokenVerifier();
  verifier.issue('good', { uid: 'fb1', email: 'a@b.in' });
  verifier.issue('new-user', { uid: 'fb-new' });
  const directory: AuthUserDirectory = {
    findAuthUser: vi.fn((uid: string) => Promise.resolve(uid === 'fb1' ? user : null)),
  };
  const guard = new AuthGuard(new Reflector(), verifier, directory);
  const run = (
    headers: Record<string, string>,
    cls: new () => { handler(): void } = PrivateController,
  ) => {
    const req = { headers } as unknown as AuthenticatedRequest;
    const ctx = httpContext(req as never, cls.prototype.handler as never, cls);
    return { req, result: guard.canActivate(ctx) };
  };
  return { verifier, directory, guard, run };
}

async function failure(promise: Promise<unknown>): Promise<{ status: number; code: string }> {
  try {
    await promise;
  } catch (e) {
    const ex = e as HttpException;
    return {
      status: ex.getStatus(),
      code: (ex.getResponse() as { code: string }).code,
    };
  }
  throw new Error('expected a rejection');
}

describe('AuthGuard', () => {
  it('lets @Public() handlers and classes through without a token', async () => {
    const { run, verifier } = setup();
    const verify = vi.spyOn(verifier, 'verify');
    await expect(run({}, OpenController).result).resolves.toBe(true);
    await expect(run({}, OpenClass).result).resolves.toBe(true);
    expect(verify).not.toHaveBeenCalled();
  });

  it('is default-deny: no Authorization header -> 401 UNAUTHENTICATED', async () => {
    const { run } = setup();
    expect(await failure(run({}).result)).toEqual({ status: 401, code: 'UNAUTHENTICATED' });
  });

  it.each(['Basic abc', 'Bearer', 'Bearer  ', 'token-without-scheme'])(
    'rejects malformed header %j',
    async (header) => {
      const { run } = setup();
      expect(await failure(run({ authorization: header }).result)).toEqual({
        status: 401,
        code: 'UNAUTHENTICATED',
      });
    },
  );

  it('rejects an invalid token with 401 UNAUTHENTICATED', async () => {
    const { run } = setup();
    expect(await failure(run({ authorization: 'Bearer nope' }).result)).toEqual({
      status: 401,
      code: 'UNAUTHENTICATED',
    });
  });

  it('maps a revoked token to 401 TOKEN_REVOKED', async () => {
    const { run, verifier } = setup();
    verifier.revoke('good');
    expect(await failure(run({ authorization: 'Bearer good' }).result)).toEqual({
      status: 401,
      code: 'TOKEN_REVOKED',
    });
  });

  it('answers 503 AUTH_NOT_CONFIGURED on protected routes when credentials are missing', async () => {
    const { run, verifier } = setup();
    verifier.setConfigured(false);
    expect(await failure(run({}).result)).toEqual({ status: 503, code: 'AUTH_NOT_CONFIGURED' });
    expect(await failure(run({ authorization: 'Bearer good' }).result)).toEqual({
      status: 503,
      code: 'AUTH_NOT_CONFIGURED',
    });
    // ... but public routes keep working.
    await expect(run({}, OpenController).result).resolves.toBe(true);
  });

  it('answers 503 AUTH_UNAVAILABLE when the identity provider is down', async () => {
    const { run, verifier } = setup();
    verifier.failWith = new TokenVerificationError('unavailable');
    expect(await failure(run({ authorization: 'Bearer good' }).result)).toEqual({
      status: 503,
      code: 'AUTH_UNAVAILABLE',
    });
  });

  it('attaches the token and the DB user (with DB roles) on success', async () => {
    const { run, directory } = setup();
    const { req, result } = run({ authorization: 'bearer good' });
    await expect(result).resolves.toBe(true);
    expect(req.firebaseToken?.uid).toBe('fb1');
    expect(req.user).toEqual(user);

    expect(directory.findAuthUser).toHaveBeenCalledWith('fb1');
  });

  it('still authenticates a valid token without a users row (req.user stays unset)', async () => {
    const { run } = setup();
    const { req, result } = run({ authorization: 'Bearer new-user' });
    await expect(result).resolves.toBe(true);
    expect(req.firebaseToken?.uid).toBe('fb-new');
    expect(req.user).toBeUndefined();
  });

  it('denies non-HTTP contexts', async () => {
    const { guard } = setup();
    const ctx = { getType: () => 'ws' } as never;
    await expect(guard.canActivate(ctx)).resolves.toBe(false);
  });
});
