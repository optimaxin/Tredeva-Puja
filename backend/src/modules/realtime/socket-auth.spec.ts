import type { AuthUser } from '../auth/auth.types.js';
import { FakeTokenVerifier } from '../auth/testing/fake-token-verifier.js';
import { TokenVerificationError } from '../auth/token-verifier.js';
import { authenticateSocket, extractToken, HandshakeError } from './socket-auth.js';

type Handshake = { auth?: unknown; headers: Record<string, string | undefined> };
const sock = (h: Partial<Handshake> = {}) =>
  ({ handshake: { auth: {}, headers: {}, ...h } }) as unknown as Parameters<typeof extractToken>[0];

const DB_USER: AuthUser = {
  id: '00000000-0000-4000-8000-0000000000aa',
  firebaseUid: 'uid-1',
  roles: ['customer'],
  permissions: [],
  phoneVerified: true,
  mustChangePassword: false,
};
const directory = (user: AuthUser | null) => ({ findAuthUser: vi.fn().mockResolvedValue(user) });

describe('extractToken', () => {
  it('reads auth.token first', () => {
    expect(
      extractToken(sock({ auth: { token: 'abc' }, headers: { authorization: 'Bearer zzz' } })),
    ).toBe('abc');
  });
  it('falls back to the Authorization bearer header', () => {
    expect(extractToken(sock({ headers: { authorization: 'Bearer zzz' } }))).toBe('zzz');
    expect(
      extractToken(sock({ auth: { token: '' }, headers: { authorization: 'bearer zzz' } })),
    ).toBe('zzz');
  });
  it.each([
    ['no credentials', sock()],
    ['non string token', sock({ auth: { token: 42 } })],
    ['Basic scheme', sock({ headers: { authorization: 'Basic abc' } })],
    ['bare Bearer', sock({ headers: { authorization: 'Bearer ' } })],
    ['token with spaces', sock({ headers: { authorization: 'Bearer a b' } })],
    ['undefined auth', sock({ auth: undefined })],
  ])('returns null for %s', (_n, s) => expect(extractToken(s)).toBeNull());
});

describe('authenticateSocket', () => {
  const failure = async (p: Promise<unknown>) => {
    const err = await p.then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(HandshakeError);
    return (err as HandshakeError).data.code;
  };

  it('answers AUTH_UNAVAILABLE when the verifier is not configured', async () => {
    const v = new FakeTokenVerifier(false);
    expect(
      await failure(authenticateSocket(sock({ auth: { token: 't' } }), v, directory(DB_USER))),
    ).toBe('AUTH_UNAVAILABLE');
  });

  it('answers UNAUTHENTICATED without a token and for an unknown token', async () => {
    const v = new FakeTokenVerifier();
    expect(await failure(authenticateSocket(sock(), v, directory(DB_USER)))).toBe(
      'UNAUTHENTICATED',
    );
    expect(
      await failure(authenticateSocket(sock({ auth: { token: 'nope' } }), v, directory(DB_USER))),
    ).toBe('UNAUTHENTICATED');
  });

  it('maps revoked and unavailable verifier failures', async () => {
    const v = new FakeTokenVerifier();
    v.issue('t', { uid: 'uid-1' });
    v.revoke('t');
    expect(
      await failure(authenticateSocket(sock({ auth: { token: 't' } }), v, directory(DB_USER))),
    ).toBe('TOKEN_REVOKED');
    v.failWith = new TokenVerificationError('unavailable');
    expect(
      await failure(authenticateSocket(sock({ auth: { token: 't' } }), v, directory(DB_USER))),
    ).toBe('AUTH_UNAVAILABLE');
    v.failWith = new TokenVerificationError('not_configured');
    expect(
      await failure(authenticateSocket(sock({ auth: { token: 't' } }), v, directory(DB_USER))),
    ).toBe('AUTH_UNAVAILABLE');
  });

  it('treats an unexpected verifier error as an invalid token', async () => {
    const v = new FakeTokenVerifier();
    vi.spyOn(v, 'verify').mockRejectedValue(new Error('boom'));
    expect(
      await failure(authenticateSocket(sock({ auth: { token: 't' } }), v, directory(DB_USER))),
    ).toBe('UNAUTHENTICATED');
  });

  it('answers USER_NOT_FOUND for a valid token without an application user', async () => {
    const v = new FakeTokenVerifier();
    v.issue('t', { uid: 'uid-1' });
    expect(
      await failure(authenticateSocket(sock({ auth: { token: 't' } }), v, directory(null))),
    ).toBe('USER_NOT_FOUND');
  });

  it('returns the database user; roles come from the DB, never from the token claims', async () => {
    const v = new FakeTokenVerifier();
    v.issue('t', { uid: 'uid-1', roleClaims: ['admin', 'super_admin'] });
    const dir = directory(DB_USER);
    const user = await authenticateSocket(sock({ auth: { token: 't' } }), v, dir);
    expect(user).toEqual(DB_USER);
    expect(user.roles).toEqual(['customer']);
    expect(dir.findAuthUser).toHaveBeenCalledWith('uid-1');
  });
});
