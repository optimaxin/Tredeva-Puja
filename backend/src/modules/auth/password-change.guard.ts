import {
  applyDecorators,
  type CanActivate,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  UseGuards,
} from '@nestjs/common';
import { ApiForbiddenResponse } from '@nestjs/swagger';
import type { AuthenticatedRequest } from './auth.types.js';

export const passwordChangeRequired = () =>
  new HttpException(
    {
      code: 'PASSWORD_CHANGE_REQUIRED',
      message: 'You must change your temporary password before continuing',
    },
    HttpStatus.FORBIDDEN,
  );

/**
 * Refuses the request with 403 PASSWORD_CHANGE_REQUIRED while `req.user.mustChangePassword` is true
 * (an admin issued a temporary password that has not been changed). The flag is freshly read from
 * `users.must_change_password` by the global AuthGuard, so this needs no dependencies.
 */
@Injectable()
export class PasswordChangedGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return false;
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (req.user?.mustChangePassword) throw passwordChangeRequired();
    return true;
  }
}

/** Route (or controller) decorator: the caller must already have replaced their temporary password. */
export const RequirePasswordChanged = () =>
  applyDecorators(
    UseGuards(PasswordChangedGuard),
    ApiForbiddenResponse({
      description: '403 PASSWORD_CHANGE_REQUIRED: change the temporary password first',
    }),
  );
