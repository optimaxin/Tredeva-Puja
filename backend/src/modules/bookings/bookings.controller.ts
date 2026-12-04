import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
  StreamableFile,
  UseInterceptors,
} from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { paymentsLimit } from '../../common/throttler/route-limits.js';
import { Idempotent } from '../../common/idempotency/idempotent.decorator.js';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodBody, ZodCreated, ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/decorators.js';
import { RequirePhoneVerified } from '../auth/phone-verified.guard.js';
import { BookingsService, type RequestContext } from './bookings.service.js';
import {
  bookingDetailSchema,
  bookingListQuerySchema,
  bookingListSchema,
  cancelBodySchema,
  cancelPreviewSchema,
  cancelResultSchema,
  creditNoteParamsSchema,
  createBookingSchema,
  idParamSchema,
  payOrderSchema,
  quoteBodySchema,
  quoteSchema,
  slotsQuerySchema,
  slotsResponseSchema,
  type BookingListQueryInput,
  type CancelBody,
  type CreateBookingBody,
  type QuoteBody,
  type SlotsQuery,
} from './dto/schemas.js';
import { CreditNoteService } from './credit-notes/credit-note.service.js';
import { InvoiceService } from './invoices/invoice.service.js';
import { PaymentsService } from './payments/payments.service.js';
import { RequestCtx } from './request-context.js';

const idPipe = new ZodValidationPipe(idParamSchema);

/** Customer booking API. Someone else's booking is a 404, never a 403. */
@ApiTags('bookings')
@ApiBearerAuth()
@UseInterceptors(NoStoreInterceptor)
@Controller('bookings')
export class BookingsController {
  constructor(
    private readonly bookings: BookingsService,
    private readonly payments: PaymentsService,
    private readonly invoices: InvoiceService,
    private readonly creditNotes: CreditNoteService,
  ) {}

  @Get('slots')
  @ApiOperation({
    summary: 'Bookable start times of one IST day (a boolean per slot, never a pandit count)',
  })
  @ZodOk(slotsResponseSchema)
  slots(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(slotsQuerySchema)) q: SlotsQuery,
  ) {
    return this.bookings.slots(user, q);
  }

  @Post('quote')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Price a booking (not stored). 409 PUJA_NOT_BOOKABLE, 422 LEAD_TIME_TOO_SHORT.',
  })
  @ZodBody(quoteBodySchema)
  @ZodOk(quoteSchema)
  quote(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(quoteBodySchema)) body: QuoteBody,
  ) {
    return this.bookings.quote(user, body);
  }

  @Post()
  @RequirePhoneVerified()
  @Idempotent({ required: true })
  @ApiOperation({
    summary:
      'Create a booking in payment_pending, storing the quote. 409 SLOT_UNAVAILABLE / PUJA_NOT_BOOKABLE, 422 ADDRESS_NOT_SERVICEABLE / LEAD_TIME_TOO_SHORT, 503 CONFIG_PLACEHOLDER (prod).',
  })
  @ZodBody(createBookingSchema)
  @ZodCreated(bookingDetailSchema)
  create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(createBookingSchema)) body: CreateBookingBody,
    @RequestCtx() ctx: RequestContext,
  ) {
    return this.bookings.create(user, body, ctx);
  }

  @Get()
  @ApiOperation({ summary: 'My bookings, newest first (cursor pagination)' })
  @ZodOk(bookingListSchema)
  list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(bookingListQuerySchema)) q: BookingListQueryInput,
  ) {
    return this.bookings.list(user, q);
  }

  @Get(':id')
  @ApiOperation({ summary: 'My booking with its timeline, payment and refunds' })
  @ZodOk(bookingDetailSchema)
  get(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.bookings.get(user, id);
  }

  @Get(':id/cancel-preview')
  @ApiOperation({ summary: 'What cancelling now would refund, without cancelling' })
  @ZodOk(cancelPreviewSchema)
  cancelPreview(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.bookings.cancelPreview(user, id);
  }

  @Get(':id/invoice')
  @ApiOperation({
    summary:
      'The GST invoice PDF (owner only; 404 BOOKING_NOT_FOUND for anyone else, 404 INVOICE_NOT_AVAILABLE until it exists)',
  })
  async invoice(
    @CurrentUser() user: AuthUser,
    @Param('id', idPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { pdf, invoice } = await this.invoices.pdfFor(user.id, id);
    // A personal document: never cached by a shared cache or the browser.
    res.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(pdf, {
      type: 'application/pdf',
      length: pdf.length,
      disposition: `attachment; filename="${invoice.number.replaceAll('/', '-')}.pdf"`,
    });
  }

  @Get(':id/credit-notes/:creditNoteId')
  @ApiOperation({
    summary:
      "A GST credit note PDF (owner only; 404 BOOKING_NOT_FOUND for anyone else, 404 CREDIT_NOTE_NOT_AVAILABLE for an unknown one or another booking's)",
  })
  async creditNote(
    @CurrentUser() user: AuthUser,
    @Param(new ZodValidationPipe(creditNoteParamsSchema))
    params: { id: string; creditNoteId: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    const { pdf, creditNote } = await this.creditNotes.pdfFor(
      user.id,
      params.id,
      params.creditNoteId,
    );
    res.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(pdf, {
      type: 'application/pdf',
      length: pdf.length,
      disposition: `attachment; filename="${creditNote.number.replaceAll('/', '-')}.pdf"`,
    });
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @Idempotent()
  @ApiOperation({
    summary:
      'Cancel. Applies the refund policy to the money captured: the refund is recorded with the cancellation and executed by a worker. 409 NOT_CANCELLABLE.',
  })
  @ZodBody(cancelBodySchema)
  @ZodOk(cancelResultSchema)
  cancel(
    @CurrentUser() user: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(cancelBodySchema)) body: CancelBody,
    @RequestCtx() ctx: RequestContext,
  ) {
    return this.bookings.cancel(user, id, body, ctx);
  }

  @Post(':id/pay')
  @HttpCode(200)
  @Throttle({ default: { limit: paymentsLimit, ttl: 60_000 } })
  @Idempotent({ required: true })
  @ApiOperation({
    summary:
      'Create (or return) the payment order. 409 QUOTE_EXPIRED (re-priced, new quote in details), ALREADY_PAID; 503 PAYMENTS_NOT_CONFIGURED / CONFIG_PLACEHOLDER.',
  })
  @ZodOk(payOrderSchema)
  pay(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.payments.createOrder(user, id);
  }
}
