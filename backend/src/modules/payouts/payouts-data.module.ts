import { Module } from '@nestjs/common';
import { DrizzlePayoutsRepository } from './drizzle/drizzle-payouts.repository.js';
import { PAYOUTS_REPOSITORY } from './repositories/payouts.repository.js';

/** Persistence for payouts, bound to the interface. Tests override the token. */
@Module({
  providers: [{ provide: PAYOUTS_REPOSITORY, useClass: DrizzlePayoutsRepository }],
  exports: [PAYOUTS_REPOSITORY],
})
export class PayoutsDataModule {}
