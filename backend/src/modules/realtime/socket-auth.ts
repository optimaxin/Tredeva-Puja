import type { Socket } from 'socket.io';
import type { AuthUser } from '../auth/auth.types.js';
import type { AuthUserDirectory } from '../auth/auth.guard.js';
import { TokenVerificationError, type TokenVerifier } from '../auth/token-verifier.js';

export type HandshakeFailure =
  | 'UNAUTHENTICATED'
  | 'TOKEN_REVOKED'
  | 'USER_NOT_FOUND'
  | 'AUTH_UNAVAILABLE'
  | 'RATE_LIMITED';

export class HandshakeError extends Error {
  readonly data: { code: HandshakeFailure };
  constructor(code: HandshakeFailure) {
    super(code);
    this.data = { code };
  }
}

/** Token from `auth.token` (browsers) or an `Authorization: Bearer` header (other clients). Never logged. */
export function extractToken(socket: Pick<Socket, 'handshake'>): string | null {
  const fromAuth: unknown = (socket.handshake.auth as { token?: unknown } | undefined)?.token;
  if (typeof fromAuth === 'string' && fromAuth.length > 0) return fromAuth;
  const header = socket.handshake.headers.authorization;
  const match = /^Bearer\s+(\S+)$/i.exec(header ?? '');
  return match?.[1] ?? null;
}

const FAILURE: Record<string, HandshakeFailure> = {
  revoked: 'TOKEN_REVOKED',
  not_configured: 'AUTH_UNAVAILABLE',
  unavailable: 'AUTH_UNAVAILABLE',
  invalid: 'UNAUTHENTICATED',
};

/**
 * The same verification path as HTTP (`TokenVerifier.verify`, which checks revocation in staging/prod) plus the same
 * freshly loaded application user (roles come from the database, never from the token).
 */
export async function authenticateSocket(
  socket: Pick<Socket, 'handshake'>,
  verifier: TokenVerifier,
  directory: AuthUserDirectory,
): Promise<AuthUser> {
  if (!verifier.isConfigured()) throw new HandshakeError('AUTH_UNAVAILABLE');
  const token = extractToken(socket);
  if (!token) throw new HandshakeError('UNAUTHENTICATED');
  let uid: string;
  try {
    uid = (await verifier.verify(token)).uid;
  } catch (err) {
    const kind = err instanceof TokenVerificationError ? err.kind : 'invalid';
    throw new HandshakeError(FAILURE[kind] ?? 'UNAUTHENTICATED');
  }
  const user = await directory.findAuthUser(uid);
  if (!user) throw new HandshakeError('USER_NOT_FOUND');
  return user;
}
