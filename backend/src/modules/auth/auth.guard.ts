import {
  type CanActivate,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import type { AuthenticatedRequest, AuthUser, VerifiedToken } from './auth.types.js';
import { IS_PUBLIC_KEY } from './decorators.js';
import { TOKEN_VERIFIER, TokenVerificationError, type TokenVerifier } from './token-verifier.js';

export const AUTH_USER_DIRECTORY = Symbol('AUTH_USER_DIRECTORY');

/** Looks up the application user (with roles read from the database) for a Firebase uid. */
export interface AuthUserDirectory {
  findAuthUser(firebaseUid: string): Promise<AuthUser | null>;
}

const unauthenticated = (message = 'Authentication required', details?: unknown) =>
  new HttpException(
    { code: 'UNAUTHENTICATED', message, ...(details !== undefined ? { details } : {}) },
    HttpStatus.UNAUTHORIZED,
  );

/**
 * Global default-deny guard: every route needs a valid, non-revoked Firebase ID token unless it
 * is marked @Public(). Attaches `req.firebaseToken` and, when the user already exists,
 * `req.user` with roles freshly loaded from the database.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  private readonly logger = new Logger(AuthGuard.name);
  /** Dev only: say WHY a token was rejected in the response, to make local sign-in debuggable. */
  private readonly exposeReasons: boolean;

  constructor(
    private readonly reflector: Reflector,
    @Inject(TOKEN_VERIFIER) private readonly verifier: TokenVerifier,
    @Inject(AUTH_USER_DIRECTORY) private readonly directory: AuthUserDirectory,
    @Optional() @Inject(ENV) env?: Env,
  ) {
    this.exposeReasons = env?.APP_ENV === 'dev' && env.NODE_ENV !== 'production';
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // Default deny: only HTTP is wired up so far, so any other transport is refused.
    if (context.getType() !== 'http') return false;
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    if (!this.verifier.isConfigured()) {
      throw new HttpException(
        { code: 'AUTH_NOT_CONFIGURED', message: 'Authentication is not configured on this server' },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const match = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '');
    if (!match?.[1]) throw unauthenticated();

    let token: VerifiedToken;
    try {
      token = await this.verifier.verify(match[1]);
    } catch (err) {
      throw this.translate(err);
    }

    req.firebaseToken = token;
    const user = await this.directory.findAuthUser(token.uid);
    if (user) req.user = user;
    return true;
  }

  private translate(err: unknown): HttpException {
    if (err instanceof TokenVerificationError) {
      switch (err.kind) {
        case 'revoked':
          return new HttpException(
            { code: 'TOKEN_REVOKED', message: 'Session was revoked. Please sign in again.' },
            HttpStatus.UNAUTHORIZED,
          );
        case 'invalid':
          // The reason is a Firebase error code or message, never the token itself.
          this.logger.warn(`Rejected ID token: ${err.message}`);
          return unauthenticated(
            'Invalid or expired token',
            this.exposeReasons ? { reason: err.message } : undefined,
          );
        case 'not_configured':
          return new HttpException(
            {
              code: 'AUTH_NOT_CONFIGURED',
              message: 'Authentication is not configured on this server',
            },
            HttpStatus.SERVICE_UNAVAILABLE,
          );
        case 'unavailable':
          this.logger.error({ err }, 'Identity provider unavailable');
          return new HttpException(
            { code: 'AUTH_UNAVAILABLE', message: 'Authentication is temporarily unavailable' },
            HttpStatus.SERVICE_UNAVAILABLE,
          );
      }
    }
    this.logger.error({ err }, 'Unexpected error while verifying token');
    return unauthenticated('Invalid or expired token');
  }
}
