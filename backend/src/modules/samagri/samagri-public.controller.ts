import { Body, Controller, Get, HttpCode, Param, Post, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodBody } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Public, Roles } from '../auth/decorators.js';
import { RequirePasswordChanged } from '../auth/password-change.guard.js';
import { scanSchema, type ScanBody } from './dto/schemas.js';
import { SamagriService } from './samagri.service.js';

/** Public verification: no login, rate limited, no PII. Anything but a live genuine unit is the same 404. */
@ApiTags('samagri')
@Public()
@UseInterceptors(NoStoreInterceptor)
@Controller('verify')
export class SamagriPublicController {
  constructor(private readonly samagri: SamagriService) {}

  @Get(':code')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'Verify a kit by its code (404 { status: INVALID } for anything else)' })
  verify(@Param('code') code: string) {
    return this.samagri.publicVerify(code);
  }
}

/** The pandit's kit scan: approved pandits only, owner-scoped to their own booking. */
@ApiTags('pandit')
@ApiBearerAuth()
@Roles('pandit')
@RequirePasswordChanged()
@UseInterceptors(NoStoreInterceptor)
@Controller('pandit/kits')
export class SamagriPanditController {
  constructor(private readonly samagri: SamagriService) {}

  @Post('scan')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Scan a kit QR for a booking. 422 KIT_INVALID, 409 KIT_ALREADY_TAKEN | KIT_MISMATCH | BOOKING_NOT_SCANNABLE | BOOKING_HAS_KIT. A re-scan of your own unit is idempotent.',
  })
  @ZodBody(scanSchema)
  scan(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(scanSchema)) body: ScanBody) {
    return this.samagri.scan(user, body);
  }
}
