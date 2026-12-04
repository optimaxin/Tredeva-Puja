import { Controller, HttpCode, Post, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { authLimit } from '../../common/throttler/route-limits.js';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodOk } from '../../common/validation/zod-openapi.js';
import type { VerifiedToken } from '../auth/auth.types.js';
import { CurrentToken } from '../auth/decorators.js';
import { meResponseSchema, type MeResponse } from './dto/schemas.js';
import { UsersService } from './users.service.js';

@ApiTags('auth')
@ApiBearerAuth()
@UseInterceptors(NoStoreInterceptor)
@Controller('auth')
export class AuthController {
  constructor(private readonly users: UsersService) {}

  /** Stricter than the global limit: 10 per minute per IP. */
  @Post('session')
  @HttpCode(200)
  @Throttle({ default: { limit: authLimit, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Create or refresh the signed-in user. Idempotent; call right after every sign-in.',
  })
  @ZodOk(meResponseSchema)
  session(@CurrentToken() token: VerifiedToken): Promise<MeResponse> {
    return this.users.createSession(token);
  }
}
