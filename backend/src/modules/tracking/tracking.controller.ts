import { Body, Controller, HttpCode, Param, Post, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodBody, ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { RequirePasswordChanged } from '../auth/password-change.guard.js';
import {
  locationBatchResultSchema,
  locationBatchSchema,
  type LocationBatch,
  type LocationBatchResult,
} from './ping.schema.js';
import { TrackingService } from './tracking.service.js';
import { z } from 'zod';

/** HTTP twin of the socket `tracking.ping`, for the pandit app's background location task. */
@ApiTags('tracking')
@ApiBearerAuth()
@Roles('pandit')
@RequirePasswordChanged()
@UseInterceptors(NoStoreInterceptor)
@Controller('pandit/jobs')
export class PanditLocationsController {
  constructor(private readonly tracking: TrackingService) {}

  @Post(':bookingId/locations')
  @HttpCode(200)
  // A background task uploads a buffered batch every ~15-30 s while on a job.
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Upload buffered location points for a job in progress (idempotent on recordedAt)',
    description:
      'Own assigned booking only (404 otherwise); 409 TRACKING_NOT_ACTIVE unless en route or arrived. Up to 60 points, none older than 30 min. Replays are reported as duplicates.',
  })
  @ZodBody(locationBatchSchema)
  @ZodOk(locationBatchResultSchema)
  upload(
    @CurrentUser() user: AuthUser,
    @Param('bookingId', new ZodValidationPipe(z.uuid())) bookingId: string,
    @Body(new ZodValidationPipe(locationBatchSchema)) body: LocationBatch,
  ): Promise<LocationBatchResult> {
    return this.tracking.handleBatch(user, bookingId, body);
  }
}
