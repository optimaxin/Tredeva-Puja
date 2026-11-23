import {
  type CanActivate,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '../../db/schema/enums.js';
import type { AuthenticatedRequest } from './auth.types.js';
import { ROLES_KEY } from './decorators.js';

/** Enforces @Roles(...). Runs after AuthGuard; the user's roles come from the database. */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;
    const required = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true;

    const user = context.switchToHttp().getRequest<AuthenticatedRequest>().user;
    if (user && required.some((role) => user.roles.includes(role))) return true;
    throw new HttpException(
      { code: 'FORBIDDEN', message: 'You do not have permission to do this' },
      HttpStatus.FORBIDDEN,
    );
  }
}
