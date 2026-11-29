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
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { Idempotent } from '../../common/idempotency/idempotent.decorator.js';
import { ZodBody } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Public } from '../auth/decorators.js';
import { RequirePhoneVerified } from '../auth/phone-verified.guard.js';
import { ShortPublicCacheInterceptor } from '../temple-pujas/short-public-cache.interceptor.js';
import {
  cancelSubscriptionSchema,
  chargesQuerySchema,
  createSubscriptionSchema,
  idParamSchema,
  verifySubscriptionSchema,
  type CancelSubscriptionBody,
  type ChargesQuery,
  type CreateSubscriptionBody,
  type VerifySubscriptionBody,
} from './dto/schemas.js';
import { SubscriptionsService } from './subscriptions.service.js';

const idPipe = new ZodValidationPipe(idParamSchema);

/** `GET /subscriptions/plans`: public. Only plans that exist at the gateway; cacheable, but only briefly (a sync should show up). */
@ApiTags('subscriptions')
@Public()
@UseInterceptors(ShortPublicCacheInterceptor)
@Controller('subscriptions/plans')
export class SubscriptionPlansController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  @Get()
  @ApiOperation({ summary: 'Premium plans on sale: code, period, amountPaise, perks (i18n keys)' })
  plans() {
    return this.subscriptions.plans();
  }
}

/**
 * Premium for the signed-in user. Someone else's subscription is a 404, never a 403. State only moves from verified
 * webhooks (and the reconcile job); `verify` below is a hint that reads the gateway.
 */
@ApiTags('subscriptions')
@ApiBearerAuth()
@UseInterceptors(NoStoreInterceptor)
@Controller('subscriptions')
export class SubscriptionsController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  // `me` routes are registered before the `:id` ones.
  @Get('me')
  @ApiOperation({
    summary:
      'My premium status: { premium, source: subscription|grant|null, currentPeriodEnd, subscription }',
  })
  me(@CurrentUser() user: AuthUser) {
    return this.subscriptions.me(user);
  }

  @Get('me/charges')
  @ApiOperation({ summary: 'My recurring payments (receipts, not tax invoices), newest first' })
  charges(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(chargesQuerySchema)) q: ChargesQuery,
  ) {
    return this.subscriptions.charges(user, q);
  }

  @Post()
  @HttpCode(200)
  @RequirePhoneVerified()
  @Idempotent({ required: true })
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Open a Razorpay subscription for checkout (subscription mode): { subscriptionId, providerSubscriptionId, keyId }. 409 PLAN_NOT_AVAILABLE | SUBSCRIPTION_EXISTS; 503 SUBSCRIPTIONS_NOT_CONFIGURED.',
  })
  @ZodBody(createSubscriptionSchema)
  create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(createSubscriptionSchema)) body: CreateSubscriptionBody,
  ) {
    return this.subscriptions.create(user, body);
  }

  @Post(':id/verify')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Checkout callback hint: verifies HMAC(payment_id|subscription_id), then reads the gateway and applies what it says. 400 PAYMENT_SIGNATURE_INVALID.',
  })
  @ZodBody(verifySubscriptionSchema)
  verify(
    @CurrentUser() user: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(verifySubscriptionSchema)) body: VerifySubscriptionBody,
  ) {
    return this.subscriptions.verify(user, id, body);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Cancel (atCycleEnd defaults to true: the paid period keeps running). Idempotent; 404 SUBSCRIPTION_NOT_FOUND for anyone but the owner.',
  })
  @ZodBody(cancelSubscriptionSchema)
  cancel(
    @CurrentUser() user: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(cancelSubscriptionSchema)) body: CancelSubscriptionBody,
  ) {
    return this.subscriptions.cancel(user, id, body);
  }
}
