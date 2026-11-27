import { Controller, Headers, HttpCode, Post, Req } from '@nestjs/common';
import { ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { Public } from '../../auth/decorators.js';
import { PaymentWebhookService, type WebhookReceipt } from './payment-webhook.service.js';

/**
 * Razorpay's server-to-server callback. No auth: the HMAC of the raw body is the credential. Rate limit is generous
 * (Razorpay retries bursts from a handful of IPs) but still bounded, so a flood of forged calls cannot hammer HMAC
 * checks unchecked.
 */
@ApiTags('webhooks')
@Public()
@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly webhooks: PaymentWebhookService) {}

  @Post('razorpay')
  @HttpCode(200)
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  @ApiExcludeEndpoint()
  razorpay(
    @Req() req: Request,
    @Headers('x-razorpay-signature') signature?: string,
    @Headers('x-razorpay-event-id') eventId?: string,
  ): Promise<Pick<WebhookReceipt, 'status'>> {
    return this.webhooks
      .receive(req.body as unknown, { signature, eventId })
      .then(({ status }) => ({ status }));
  }
}
