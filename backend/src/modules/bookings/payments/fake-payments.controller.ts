import { Body, Controller, HttpCode, Post, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { NoStoreInterceptor } from '../../../common/http/no-store.interceptor.js';
import { ZodBody, ZodOk } from '../../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../../common/validation/zod-validation.pipe.js';
import type { AuthUser } from '../../auth/auth.types.js';
import { CurrentUser } from '../../auth/decorators.js';
import {
  fakeCaptureResultSchema,
  fakeCaptureSchema,
  type FakeCaptureBody,
} from '../dto/schemas.js';
import { PaymentsService } from './payments.service.js';

/**
 * DEV ONLY. Plays "the customer paid" against the fake provider so payment_pending -> confirmed can be driven locally
 * and in tests. With any other provider (always the case in staging/prod) this route answers 404 BOOKING_NOT_FOUND.
 */
@ApiTags('payments')
@ApiBearerAuth()
@UseInterceptors(NoStoreInterceptor)
@Controller('payments/fake')
export class FakePaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('capture')
  @HttpCode(200)
  @ApiOperation({ summary: 'DEV ONLY: capture the open fake order of one of my bookings' })
  @ZodBody(fakeCaptureSchema)
  @ZodOk(fakeCaptureResultSchema)
  capture(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(fakeCaptureSchema)) body: FakeCaptureBody,
  ) {
    return this.payments.fakeCapture(user, body);
  }
}
