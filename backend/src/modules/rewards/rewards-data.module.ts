import { Module } from '@nestjs/common';
import { DrizzleRewardsRepository } from './drizzle/drizzle-rewards.repository.js';
import { REWARDS_REPOSITORY } from './repositories/rewards.repository.js';

/** Persistence for rewards (tiers, milestones, loyalty ledger and config, referrals), bound to the interface. Tests override the token. */
@Module({
  providers: [{ provide: REWARDS_REPOSITORY, useClass: DrizzleRewardsRepository }],
  exports: [REWARDS_REPOSITORY],
})
export class RewardsDataModule {}
