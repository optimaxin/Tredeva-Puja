import {
  type CanActivate,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Permission } from '../../db/schema/permissions.js';
import type { AuthenticatedRequest } from './auth.types.js';
import { PERMISSIONS_KEY } from './decorators.js';

/**
 * Enforces @RequirePermissions(...) (all-of). Runs after AuthGuard and RolesGuard; the caller's
 * permissions were freshly loaded from the database by AuthGuard, so revoking a permission takes
 * effect on the very next request. A route with no @RequirePermissions is not affected.
 */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;
    const required = this.reflector.getAllAndOverride<Permission[] | undefined>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true;

    const user = context.switchToHttp().getRequest<AuthenticatedRequest>().user;
    if (user && required.every((p) => user.permissions.includes(p))) return true;
    throw new HttpException(
      {
        code: 'FORBIDDEN',
        message: 'You do not have access to this feature',
        details: { required },
      },
      HttpStatus.FORBIDDEN,
    );
  }
}
