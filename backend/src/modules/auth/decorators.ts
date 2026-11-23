import {
  createParamDecorator,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  SetMetadata,
} from '@nestjs/common';
import type { Role } from '../../db/schema/enums.js';
import type { Permission } from '../../db/schema/permissions.js';
import type { AuthenticatedRequest, AuthUser, VerifiedToken } from './auth.types.js';

export const IS_PUBLIC_KEY = 'auth:isPublic';
export const ROLES_KEY = 'auth:roles';
export const PERMISSIONS_KEY = 'auth:permissions';

/** Opts a route (or controller) out of the global default-deny AuthGuard. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/** Requires the user to hold AT LEAST ONE of the listed roles (checked against the database). */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);

/**
 * Requires the caller to hold ALL listed feature permissions (checked against the database).
 * admin / super_admin hold every permission, so they always pass. Pair it with
 * @Roles('admin', 'super_admin', 'staff') so customers are turned away by role first.
 */
export const RequirePermissions = (...permissions: Permission[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);

/** The application user. 404 USER_NOT_FOUND if the token is valid but /auth/session never ran. */
export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext) => {
  const user = ctx.switchToHttp().getRequest<AuthenticatedRequest>().user;
  if (!user) {
    throw new HttpException(
      {
        code: 'USER_NOT_FOUND',
        message: 'No profile for this account yet. Call POST /auth/session first.',
      },
      HttpStatus.NOT_FOUND,
    );
  }
  return user satisfies AuthUser;
});

/** The verified Firebase identity (works before the `users` row exists). */
export const CurrentToken = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): VerifiedToken => {
    const token = ctx.switchToHttp().getRequest<AuthenticatedRequest>().firebaseToken;
    if (!token) {
      throw new HttpException(
        { code: 'UNAUTHENTICATED', message: 'Authentication required' },
        HttpStatus.UNAUTHORIZED,
      );
    }
    return token;
  },
);
