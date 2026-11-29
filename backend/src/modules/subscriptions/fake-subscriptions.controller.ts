import { Body, Controller, HttpCode, Inject, Post, UseInterceptors } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodBody } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/decorators.js';
import { subscriptionNotFound } from './errors.js';
import { fakeSimulateSchema, type FakeSimulateBody } from './dto/schemas.js';
import { FakeSubscriptionProvider } from './provider/fake-subscription.provider.js';
import {
  SUBSCRIPTION_PROVIDER,
  type SubscriptionProvider,
} from './provider/subscription-provider.js';
import {
  SUBSCRIPTIONS_REPOSITORY,
  type SubscriptionsRepository,
} from './repositories/subscriptions.repository.js';
import { SubscriptionSyncService } from './subscription-sync.service.js';

/**
 * DEV ONLY. Plays "the customer paid / the billing engine ran" against the FAKE subscription provider, through the same
 * handler the real webhook uses (minus the HMAC), so checkout -> active -> renewal -> cancel can be driven locally. With any
 * other provider (always the case in staging/prod) it answers 404 SUBSCRIPTION_NOT_FOUND.
 */
@ApiTags('subscriptions')
@ApiBearerAuth()
@UseInterceptors(NoStoreInterceptor)
@Controller('subscriptions/fake')
export class FakeSubscriptionsController {
  constructor(
    @Inject(SUBSCRIPTION_PROVIDER) private readonly provider: SubscriptionProvider,
    @Inject(SUBSCRIPTIONS_REPOSITORY) private readonly repo: SubscriptionsRepository,
    private readonly sync: SubscriptionSyncService,
  ) {}

  @Post('simulate')
  @HttpCode(200)
  @ApiOperation({ summary: 'DEV ONLY: play a gateway event for one of my subscriptions' })
  @ZodBody(fakeSimulateSchema)
  async simulate(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(fakeSimulateSchema)) body: FakeSimulateBody,
  ) {
    const fake = this.provider;
    if (!(fake instanceof FakeSubscriptionProvider)) throw subscriptionNotFound();
    const sub = await this.repo.findOwnedSubscription(user.id, body.subscriptionId);
    if (!sub) throw subscriptionNotFound();
    const id = sub.providerSubscriptionId;

    let name: string;
    let payment: ReturnType<FakeSubscriptionProvider['simulateRenewal']>['payment'] | undefined;
    switch (body.event) {
      case 'activate':
        name = 'subscription.charged';
        payment = fake.simulateFirstCharge(id).payment;
        break;
      case 'renew':
        name = 'subscription.charged';
        payment = fake.simulateRenewal(id).payment;
        break;
      case 'pending':
        fake.simulateStatus(id, 'pending');
        name = 'subscription.pending';
        break;
      case 'halt':
        fake.simulateStatus(id, 'halted');
        name = 'subscription.halted';
        break;
      case 'cycle_end':
        fake.simulateCycleEnd(id);
        name = 'subscription.cancelled';
        break;
    }
    const result = await this.sync.handle({
      kind: 'subscription',
      event: name,
      eventId: `evt_fake_${randomUUID()}`,
      createdAt: Math.floor(Date.now() / 1000),
      subscription: fake.webhookEntity(id) as never,
      payment: payment ? (fake.paymentEntity(payment) as never) : undefined,
    });
    return { event: name, note: result.note ?? null };
  }
}
