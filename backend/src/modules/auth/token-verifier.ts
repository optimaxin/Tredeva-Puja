import type { VerifiedToken } from './auth.types.js';

export const TOKEN_VERIFIER = Symbol('TOKEN_VERIFIER');
export const CLAIMS_WRITER = Symbol('CLAIMS_WRITER');

export type TokenFailure = 'invalid' | 'revoked' | 'not_configured' | 'unavailable';

export class TokenVerificationError extends Error {
  constructor(
    public readonly kind: TokenFailure,
    message: string = kind,
  ) {
    super(message);
    this.name = 'TokenVerificationError';
  }
}

/**
 * Verifies a Firebase ID token INCLUDING revocation. Implementations throw
 * TokenVerificationError. Tests inject a fake by overriding the TOKEN_VERIFIER provider.
 */
export interface TokenVerifier {
  /** False when no credentials are available; protected routes then answer 503. */
  isConfigured(): boolean;
  verify(idToken: string): Promise<VerifiedToken>;
}

export interface ClaimsWriter {
  /** Replaces the `roles` custom claim. Best effort; must not throw. */
  setRoleClaims(firebaseUid: string, roles: string[]): Promise<void>;
}
