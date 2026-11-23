import type { VerifiedToken } from '../auth.types.js';
import {
  type ClaimsWriter,
  type TokenVerifier,
  TokenVerificationError,
} from '../token-verifier.js';

/**
 * Test double for the Firebase Admin wrapper. Register tokens with `issue()`; unknown tokens are
 * "invalid", revoked ones throw `revoked`. Records every claims write.
 */
export class FakeTokenVerifier implements TokenVerifier, ClaimsWriter {
  readonly claimWrites: Array<{ firebaseUid: string; roles: string[] }> = [];
  private readonly tokens = new Map<string, VerifiedToken>();
  private readonly revoked = new Set<string>();
  /** When set, verify() fails with this kind (e.g. 'unavailable'). */
  failWith: TokenVerificationError | null = null;

  constructor(private configured = true) {}

  setConfigured(value: boolean): void {
    this.configured = value;
  }

  /** Registers `Bearer <token>` as a valid token for `claims.uid`. */
  issue(token: string, claims: Partial<VerifiedToken> & { uid: string }): void {
    this.tokens.set(token, { roleClaims: [], phoneVerified: false, ...claims });
  }

  revoke(token: string): void {
    this.revoked.add(token);
  }

  isConfigured(): boolean {
    return this.configured;
  }

  verify(idToken: string): Promise<VerifiedToken> {
    if (this.failWith) return Promise.reject(this.failWith);
    if (this.revoked.has(idToken)) return Promise.reject(new TokenVerificationError('revoked'));
    const found = this.tokens.get(idToken);
    if (!found) return Promise.reject(new TokenVerificationError('invalid'));
    return Promise.resolve({ ...found });
  }

  setRoleClaims(firebaseUid: string, roles: string[]): Promise<void> {
    this.claimWrites.push({ firebaseUid, roles });
    return Promise.resolve();
  }
}
