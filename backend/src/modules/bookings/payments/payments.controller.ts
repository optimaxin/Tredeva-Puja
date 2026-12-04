import { Body, Controller, HttpCode, Post, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { paymentsLimit } from '../../../common/throttler/route-limits.js';
import { NoStoreInterceptor } from '../../../common/http/no-store.interceptor.js';
import { ZodBody, ZodOk } from '../../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../../common/validation/zod-validation.pipe.js';
import type { AuthUser } from '../../auth/auth.types.js';
import { CurrentUser } from '../../auth/decorators.js';
import {
  bookingDetailSchema,
  verifyPaymentSchema,
  type VerifyPaymentBody,
} from '../dto/schemas.js';
import { PaymentsService } from './payments.service.js';

@ApiTags('payments')
@ApiBearerAuth()
@UseInterceptors(NoStoreInterceptor)
@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('verify')
  @HttpCode(200)
  @Throttle({ default: { limit: paymentsLimit, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Checkout callback: verify the signature, confirm the payment with the gateway, optimistically confirm the booking (the webhook finalises). 400 PAYMENT_SIGNATURE_INVALID, 404, 409 PAYMENT_AMOUNT_MISMATCH / SLOT_UNAVAILABLE, 503.',
  })
  @ZodBody(verifyPaymentSchema)
  @ZodOk(bookingDetailSchema)
  verify(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(verifyPaymentSchema)) body: VerifyPaymentBody,
  ) {
    return this.payments.verify(user, body);
  }
}
