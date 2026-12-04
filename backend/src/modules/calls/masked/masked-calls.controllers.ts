import { Controller, HttpCode, Param, Post, Body, Query, UnauthorizedException } from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeEndpoint, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { UseInterceptors } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { NoStoreInterceptor } from '../../../common/http/no-store.interceptor.js';
import { ZodOk } from '../../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../../common/validation/zod-validation.pipe.js';
import type { AuthUser } from '../../auth/auth.types.js';
import { CurrentUser, Public, Roles } from '../../auth/decorators.js';
import { MaskedCallsService } from './masked-calls.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
const resultSchema = z.object({ callId: z.uuid(), status: z.literal('requested') });
const SUMMARY =
  "Bridge a phone call between the customer and the pandit of this booking through a masked number (Exotel); neither sees the other's number. 403 CALL_NOT_ALLOWED, 409 CALL_NUMBER_UNAVAILABLE / CALL_IN_PROGRESS, 429, 502 CALL_PROVIDER_ERROR, 503 MASKED_CALLS_DISABLED.";

@ApiTags('calls')
@ApiBearerAuth()
@UseInterceptors(NoStoreInterceptor)
@Controller('bookings/:id/call')
export class MaskedCallsController {
  constructor(private readonly calls: MaskedCallsService) {}

  @Post('masked')
  @HttpCode(200)
  @ApiOperation({ summary: SUMMARY })
  @ZodOk(resultSchema)
  request(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.calls.request(user, id, 'customer');
  }
}

@ApiTags('calls')
@ApiBearerAuth()
@Roles('pandit')
@UseInterceptors(NoStoreInterceptor)
@Controller('pandit/jobs/:bookingId/call')
export class PanditMaskedCallsController {
  constructor(private readonly calls: MaskedCallsService) {}

  @Post('masked')
  @HttpCode(200)
  @ApiOperation({ summary: SUMMARY })
  @ZodOk(resultSchema)
  request(@CurrentUser() user: AuthUser, @Param('bookingId', idPipe) id: string) {
    return this.calls.request(user, id, 'pandit');
  }
}

/** Exotel's status callback. No login: the shared token in the URL is the credential (constant-time compared). */
@ApiTags('webhooks')
@Public()
@Controller('webhooks/exotel')
export class ExotelWebhookController {
  constructor(private readonly calls: MaskedCallsService) {}

  @Post('call-status')
  @HttpCode(200)
  @Throttle({ default: { limit: 300, ttl: 60_000 } })
  @ApiExcludeEndpoint()
  status(@Query('token') token: string | undefined, @Body() body: unknown) {
    if (!this.calls.verifyToken(typeof token === 'string' ? token : undefined)) {
      throw new UnauthorizedException({ code: 'INVALID_WEBHOOK', message: 'Invalid webhook token' });
    }
    return this.calls.onStatus(body);
  }
}
