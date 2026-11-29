import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { AUTH_USER_DIRECTORY, type AuthUserDirectory } from '../auth/auth.guard.js';
import type { AuthUser } from '../auth/auth.types.js';
import {
  TOKEN_VERIFIER,
  TokenVerificationError,
  type TokenVerifier,
} from '../auth/token-verifier.js';

/**
 * For the one route that serves both anonymous and signed-in viewers (POST /library/videos/:slug/playback): no
 * Authorization header means anonymous, a header that does not verify is still a 401 (never silently downgraded).
 * Returns the application user when the token's uid has a profile, else null.
 */
@Injectable()
export class OptionalUserResolver {
  constructor(
    @Inject(TOKEN_VERIFIER) private readonly verifier: TokenVerifier,
    @Inject(AUTH_USER_DIRECTORY) private readonly directory: AuthUserDirectory,
  ) {}

  async resolve(req: Pick<Request, 'headers'>): Promise<AuthUser | null> {
    const header = req.headers.authorization;
    if (header === undefined || header === '') return null;
    const match = /^Bearer\s+(\S+)$/i.exec(header);
    if (!match?.[1]) throw unauthenticated();
    if (!this.verifier.isConfigured()) {
      throw new HttpException(
        { code: 'AUTH_NOT_CONFIGURED', message: 'Authentication is not configured on this server' },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    try {
      const token = await this.verifier.verify(match[1]);
      return await this.directory.findAuthUser(token.uid);
    } catch (err) {
      if (err instanceof TokenVerificationError) {
        if (err.kind === 'unavailable' || err.kind === 'not_configured') {
          throw new HttpException(
            { code: 'AUTH_UNAVAILABLE', message: 'Authentication is temporarily unavailable' },
            HttpStatus.SERVICE_UNAVAILABLE,
          );
        }
        throw unauthenticated(
          err.kind === 'revoked' ? 'Session was revoked. Please sign in again.' : undefined,
        );
      }
      throw err;
    }
  }
}

export const unauthenticated = (message = 'Authentication required') =>
  new HttpException({ code: 'UNAUTHENTICATED', message }, HttpStatus.UNAUTHORIZED);
