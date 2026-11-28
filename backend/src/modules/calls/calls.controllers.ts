import { Controller, HttpCode, Param, Post, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { CallsService } from './calls.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
const callTokenSchema = z.object({
  url: z.string(),
  token: z.string(),
  room: z.string(),
  expiresAt: z.string(),
});

const SUMMARY =
  'Mint a LiveKit token for this booking\'s audio room. 403 CALL_NOT_ALLOWED (outside the window / status), 503 CALLS_NOT_CONFIGURED.';

@ApiTags('calls')
@ApiBearerAuth()
@UseInterceptors(NoStoreInterceptor)
@Controller('bookings/:id/call')
export class CallsController {
  constructor(private readonly calls: CallsService) {}

  @Post('token')
  @HttpCode(200)
  @ApiOperation({ summary: SUMMARY })
  @ZodOk(callTokenSchema)
  token(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.calls.issueToken(user, id, 'customer');
  }
}

@ApiTags('calls')
@ApiBearerAuth()
@Roles('pandit')
@UseInterceptors(NoStoreInterceptor)
@Controller('pandit/jobs/:bookingId/call')
export class PanditCallsController {
  constructor(private readonly calls: CallsService) {}

  @Post('token')
  @HttpCode(200)
  @ApiOperation({ summary: SUMMARY })
  @ZodOk(callTokenSchema)
  token(@CurrentUser() user: AuthUser, @Param('bookingId', idPipe) id: string) {
    return this.calls.issueToken(user, id, 'pandit');
  }
}
