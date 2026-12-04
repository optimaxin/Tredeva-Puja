import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { paymentsLimit } from '../../common/throttler/route-limits.js';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { Idempotent } from '../../common/idempotency/idempotent.decorator.js';
import { ZodBody, ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/decorators.js';
import { RequirePhoneVerified } from '../auth/phone-verified.guard.js';
import {
  bookingListSchema,
  bookingViewSchema,
  bookSlotSchema,
  idParamSchema,
  listQuerySchema,
  payOrderSchema,
  verifyBookingSchema,
  type BookSlotBody,
  type ListQuery,
  type VerifyBookingBody,
} from './dto/schemas.js';
import { TempleBookingsService } from './temple-bookings.service.js';

const idPipe = new ZodValidationPipe(idParamSchema);

/**
 * Temple puja bookings for the devotee. Someone else's booking is a 404, never a 403. The money-creating POSTs (`book`, `pay`)
 * need an Idempotency-Key and a verified phone (as booking payments do). Responses are private (never cached): the booking
 * carries the stream link inside its window.
 */
@ApiTags('temple-pujas')
@ApiBearerAuth()
@UseInterceptors(NoStoreInterceptor)
@Controller()
export class TempleBookingsController {
  constructor(private readonly bookings: TempleBookingsService) {}

  @Post('temple-pujas/slots/:id/book')
  @HttpCode(200)
  @RequirePhoneVerified()
  @Idempotent({ required: true })
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Take a seat and hold it for 15 minutes (status held). 409 SLOT_FULL | SLOT_CLOSED | TEMPLE_NOT_BOOKABLE | TOO_MANY_HOLDS, 422 VIEWING_MODE_NOT_OFFERED.',
  })
  @ZodBody(bookSlotSchema)
  @ZodOk(bookingViewSchema)
  book(
    @CurrentUser() user: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(bookSlotSchema)) body: BookSlotBody,
  ) {
    return this.bookings.book(user, id, body);
  }

  @Post('temple-bookings/:id/pay')
  @Throttle({ default: { limit: paymentsLimit, ttl: 60_000 } })
  @HttpCode(200)
  @RequirePhoneVerified()
  @Idempotent({ required: true })
  @ApiOperation({
    summary:
      'Create (or return) the payment order; its one transfer is price minus commission. 409 HOLD_EXPIRED | ALREADY_PAID | TEMPLE_NOT_BOOKABLE.',
  })
  @ZodOk(payOrderSchema)
  pay(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.bookings.pay(user, id);
  }

  @Post('temple-bookings/verify')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Checkout callback: verify the signature, confirm the payment with the gateway, optimistically confirm the booking (the webhook finalises). 400 PAYMENT_SIGNATURE_INVALID, 409 PAYMENT_AMOUNT_MISMATCH.',
  })
  @ZodBody(verifyBookingSchema)
  @ZodOk(bookingViewSchema)
  verify(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(verifyBookingSchema)) body: VerifyBookingBody,
  ) {
    return this.bookings.verify(user, body);
  }

  @Get('me/temple-bookings')
  @ApiOperation({ summary: 'My temple puja bookings, newest first (cursor pagination)' })
  @ZodOk(bookingListSchema)
  list(@CurrentUser() user: AuthUser, @Query(new ZodValidationPipe(listQuerySchema)) q: ListQuery) {
    return this.bookings.list(user, q);
  }

  @Get('me/temple-bookings/:id')
  @ApiOperation({
    summary:
      'One of my bookings. streamUrl / recordingUrl only for a confirmed booking of the right mode inside its window, else null.',
  })
  @ZodOk(bookingViewSchema)
  get(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.bookings.get(user, id);
  }
}
