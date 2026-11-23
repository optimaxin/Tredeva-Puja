import {
  applyDecorators,
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UseGuards,
} from '@nestjs/common';
import { ApiForbiddenResponse } from '@nestjs/swagger';
import type { AuthenticatedRequest } from './auth.types.js';
import { phoneNotVerified } from './phone-verification.service.js';

/**
 * Refuses the request with 403 PHONE_NOT_VERIFIED unless `req.user.phoneVerified` is true.
 * `req.user` is attached by the global AuthGuard with `phoneVerified` freshly read from
 * `users.phone_verified_at`, so this needs no dependencies and works in any module.
 */
@Injectable()
export class PhoneVerifiedGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return false;
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!req.user?.phoneVerified) throw phoneNotVerified();
    return true;
  }
}

/**
 * Route (or controller) decorator: the caller must have an OTP-verified phone number.
 * EVERY endpoint that creates a booking MUST use it.
 */
export const RequirePhoneVerified = () =>
  applyDecorators(
    UseGuards(PhoneVerifiedGuard),
    ApiForbiddenResponse({ description: '403 PHONE_NOT_VERIFIED: verify a phone number first' }),
  );
