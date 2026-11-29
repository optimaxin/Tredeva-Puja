import { Module } from '@nestjs/common';
import { DrizzleSubscriptionsRepository } from './drizzle/drizzle-subscriptions.repository.js';
import { SUBSCRIPTIONS_REPOSITORY } from './repositories/subscriptions.repository.js';

/** Persistence for subscriptions (plans, subscriptions, charges, webhook dedupe, grants), bound to the interface. Tests override the token. */
@Module({
  providers: [{ provide: SUBSCRIPTIONS_REPOSITORY, useClass: DrizzleSubscriptionsRepository }],
  exports: [SUBSCRIPTIONS_REPOSITORY],
})
export class SubscriptionsDataModule {}
