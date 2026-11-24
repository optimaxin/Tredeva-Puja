import { Controller, HttpCode, Post, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodOk } from '../../common/validation/zod-openapi.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/decorators.js';
import { meResponseSchema, type MeResponse } from '../users/dto/schemas.js';
import { PasswordChangedService } from './password-changed.service.js';

@ApiTags('me')
@ApiBearerAuth()
@UseInterceptors(NoStoreInterceptor)
@Controller('me')
export class MePasswordController {
  constructor(private readonly passwordChanged: PasswordChangedService) {}

  /**
   * Call right after the client changed the temporary password in Firebase (updatePassword) and
   * refreshed its ID token. Idempotent: a user with no pending change just gets their profile.
   */
  @Post('password-changed')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Confirm the temporary password was replaced; clears mustChangePassword',
    description: '409 PASSWORD_NOT_CHANGED when Firebase shows the password has not changed yet.',
  })
  @ZodOk(meResponseSchema)
  confirm(@CurrentUser() user: AuthUser): Promise<MeResponse> {
    return this.passwordChanged.confirm(user);
  }
}
