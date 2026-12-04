import { Controller, Get, Header, Headers, HttpCode, Post, Query, Req } from '@nestjs/common';
import { ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { Public } from '../../auth/decorators.js';
import { whatsappVerifyRejected } from '../errors.js';
import { WhatsappWebhookService } from './whatsapp-webhook.service.js';

/**
 * Meta's WhatsApp webhook. No auth: GET is the subscription handshake (verify token), POST is signed
 * (`X-Hub-Signature-256` over the raw body). Both answer 403/401 until the channel is enabled and configured.
 */
@ApiTags('webhooks')
@Public()
@Controller('webhooks')
export class WhatsappWebhookController {
  constructor(private readonly webhook: WhatsappWebhookService) {}

  @Get('whatsapp')
  @Header('Content-Type', 'text/plain; charset=utf-8')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiExcludeEndpoint()
  verify(
    @Query('hub.mode') mode?: string,
    @Query('hub.verify_token') token?: string,
    @Query('hub.challenge') challenge?: string,
  ): string {
    if (typeof mode !== 'string' || typeof token !== 'string' || typeof challenge !== 'string') {
      throw whatsappVerifyRejected();
    }
    return this.webhook.verifyChallenge(mode, token, challenge);
  }

  @Post('whatsapp')
  @HttpCode(200)
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  @ApiExcludeEndpoint()
  async receive(
    @Req() req: Request,
    @Headers('x-hub-signature-256') signature?: string,
  ): Promise<{ status: 'ok' }> {
    await this.webhook.receive(req.body as unknown, signature);
    return { status: 'ok' };
  }
}
