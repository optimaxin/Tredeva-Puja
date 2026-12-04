import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Res,
  StreamableFile,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { paymentsLimit } from '../../common/throttler/route-limits.js';
import type { Response } from 'express';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { Idempotent } from '../../common/idempotency/idempotent.decorator.js';
import { ZodBody, ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Public } from '../auth/decorators.js';
import { RequirePhoneVerified } from '../auth/phone-verified.guard.js';
import { PublicCacheInterceptor } from '../catalog/public-cache.interceptor.js';
import { slugParamSchema } from '../temples/dto/schemas.js';
import { templeNotFound } from '../temples/errors.js';
import {
  TEMPLES_REPOSITORY,
  type TemplesRepository,
} from '../temples/repositories/temples.repository.js';
import { ChadawaReceiptService } from './chadawa-receipt.service.js';
import { ChadawaService } from './chadawa.service.js';
import { toPublicOffering } from './chadawa-view.js';
import {
  chadawaListSchema,
  chadawaViewSchema,
  createQuoteSchema,
  idParamSchema,
  listQuerySchema,
  payOrderSchema,
  quoteViewSchema,
  verifyChadawaSchema,
  type CreateQuoteBody,
  type ListQuery,
  type VerifyChadawaBody,
} from './dto/schemas.js';
import { CHADAWA_REPOSITORY, type ChadawaRepository } from './repositories/chadawa.repository.js';

const idPipe = new ZodValidationPipe(idParamSchema);

/** `GET /temples/:slug/offerings`: public, cacheable, only for a temple that can take money. */
@ApiTags('chadawa')
@Public()
@UseInterceptors(PublicCacheInterceptor)
@Controller('temples')
export class ChadawaPublicController {
  constructor(
    @Inject(TEMPLES_REPOSITORY) private readonly temples: TemplesRepository,
    @Inject(CHADAWA_REPOSITORY) private readonly repo: ChadawaRepository,
  ) {}

  @Get(':slug/offerings')
  @ApiOperation({
    summary: 'Active offerings of a bookable temple (404 TEMPLE_NOT_FOUND otherwise)',
  })
  async offerings(@Param('slug', new ZodValidationPipe(slugParamSchema)) slug: string) {
    const temple = await this.temples.findBookableBySlug(slug);
    if (!temple) throw templeNotFound();
    const items = await this.repo.listOfferings(temple.id, { activeOnly: true });
    return { items: items.map(toPublicOffering) };
  }
}

/**
 * Chadawa for the devotee. Someone else's offering is a 404, never a 403. Money-creating `pay` needs an Idempotency-Key and
 * a verified phone (as booking payments do).
 */
@ApiTags('chadawa')
@ApiBearerAuth()
@UseInterceptors(NoStoreInterceptor)
@Controller()
export class ChadawaController {
  constructor(
    private readonly chadawa: ChadawaService,
    private readonly receipts: ChadawaReceiptService,
  ) {}

  @Post('chadawa/quotes')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Quote an offering: the offering and the convenience fee are separate. 409 TEMPLE_NOT_BOOKABLE, 422 OFFERING_AMOUNT_INVALID.',
  })
  @ZodBody(createQuoteSchema)
  @ZodOk(quoteViewSchema)
  quote(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(createQuoteSchema)) body: CreateQuoteBody,
  ) {
    return this.chadawa.quote(user, body);
  }

  @Post('chadawa/quotes/:id/pay')
  @Throttle({ default: { limit: paymentsLimit, ttl: 60_000 } })
  @HttpCode(200)
  @RequirePhoneVerified()
  @Idempotent({ required: true })
  @ApiOperation({
    summary:
      'Create (or return) the payment order; its one transfer is exactly the offering. 409 QUOTE_EXPIRED (new quote in details), ALREADY_PAID, TEMPLE_NOT_BOOKABLE; 503 CONFIG_PLACEHOLDER (prod) / PAYMENTS_NOT_CONFIGURED.',
  })
  @ZodOk(payOrderSchema)
  pay(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.chadawa.pay(user, id);
  }

  @Post('chadawa/verify')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Checkout callback: verify the signature, confirm the payment with the gateway, optimistically mark it paid (the webhook finalises). 400 PAYMENT_SIGNATURE_INVALID, 409 PAYMENT_AMOUNT_MISMATCH.',
  })
  @ZodBody(verifyChadawaSchema)
  @ZodOk(chadawaViewSchema)
  verify(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(verifyChadawaSchema)) body: VerifyChadawaBody,
  ) {
    return this.chadawa.verify(user, body);
  }

  @Get('me/offerings')
  @ApiOperation({ summary: 'My offerings (paid and refunded), newest first (cursor pagination)' })
  @ZodOk(chadawaListSchema)
  list(@CurrentUser() user: AuthUser, @Query(new ZodValidationPipe(listQuerySchema)) q: ListQuery) {
    return this.chadawa.list(user, q);
  }

  @Get('me/offerings/:id')
  @ApiOperation({ summary: 'One of my offerings' })
  @ZodOk(chadawaViewSchema)
  get(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string) {
    return this.chadawa.get(user, id);
  }

  @Get('me/offerings/:id/receipt')
  @ApiOperation({
    summary:
      'The offering receipt PDF (owner only; 404 CHADAWA_NOT_FOUND for anyone else, 404 RECEIPT_NOT_AVAILABLE until it exists)',
  })
  async receipt(
    @CurrentUser() user: AuthUser,
    @Param('id', idPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { pdf, receipt } = await this.receipts.pdfFor(user.id, id);
    // A personal document: never cached by a shared cache or the browser.
    res.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(pdf, {
      type: 'application/pdf',
      length: pdf.length,
      disposition: `attachment; filename="${receipt.number.replaceAll('/', '-')}.pdf"`,
    });
  }
}
