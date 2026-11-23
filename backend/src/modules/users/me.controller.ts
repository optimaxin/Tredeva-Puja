import { Body, Controller, Get, HttpCode, Patch, Post, UseInterceptors } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodBody, ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import type { AuthUser, VerifiedToken } from '../auth/auth.types.js';
import { CurrentToken, CurrentUser } from '../auth/decorators.js';
import {
  meResponseSchema,
  updateMeSchema,
  type MeResponse,
  type UpdateMeInput,
} from './dto/schemas.js';
import { UsersService } from './users.service.js';

@ApiTags('me')
@ApiBearerAuth()
@UseInterceptors(NoStoreInterceptor)
@Controller('me')
export class MeController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @ApiOperation({ summary: 'The signed-in user (404 USER_NOT_FOUND before POST /auth/session)' })
  @ZodOk(meResponseSchema)
  get(@CurrentUser() user: AuthUser): Promise<MeResponse> {
    return this.users.getMe(user.id);
  }

  @Patch()
  @ApiOperation({ summary: 'Update display name and/or locale' })
  @ZodBody(updateMeSchema)
  @ZodOk(meResponseSchema)
  update(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(updateMeSchema)) body: UpdateMeInput,
  ): Promise<MeResponse> {
    return this.users.updateMe(user.id, body);
  }

  /**
   * Call right after the client linked a phone to the Firebase account and refreshed its ID token.
   * Resolves the user like GET /me: no `users` row yet is 404 USER_NOT_FOUND (checked first).
   */
  @Post('phone/verify')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Record the OTP-verified phone from the (fresh) ID token; idempotent',
    description:
      'Requires the ID token to carry a phone number that Firebase verified by OTP. Sets phoneVerifiedAt once and keeps the earliest value.',
  })
  @ApiBadRequestResponse({
    description: '400 PHONE_TOKEN_MISSING: the token has no OTP-verified phone yet',
  })
  @ZodOk(meResponseSchema)
  verifyPhone(
    @CurrentUser() user: AuthUser,
    @CurrentToken() token: VerifiedToken,
  ): Promise<MeResponse> {
    return this.users.verifyPhone(user.id, token);
  }
}
