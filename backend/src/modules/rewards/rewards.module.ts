import { Global, Module, type OnModuleInit } from '@nestjs/common';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { AuthModule } from '../auth/auth.module.js';
import { BookingsModule } from '../bookings/bookings.module.js';
import { TransitionObservers } from '../bookings/transition-observers.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { PayoutsModule } from '../payouts/payouts.module.js';
import { IdentityDataModule } from '../users/identity-data.module.js';
import { LOYALTY_PORT } from './loyalty.port.js';
import { LoyaltyService } from './loyalty.service.js';
import { MilestonesService } from './milestones.service.js';
import { ReferralService } from './referral.service.js';
import { RewardsAdminService } from './rewards-admin.service.js';
import { RewardsCompletionService } from './rewards-completion.service.js';
import { RewardsDataModule } from './rewards-data.module.js';
import {
  MeRewardsController,
  PanditRewardsController,
  RewardsAdminController,
} from './rewards.controller.js';
import { RewardsHandlers } from './rewards.handlers.js';

/**
 * Rewards (slice 9d): pandit milestone tiers, the append-only loyalty ledger and referral codes. Provides and exports
 * `LOYALTY_PORT` (global, so reviews inject it with `@Optional()` without importing this module). Consumes `BONUS_PORT`
 * (payouts, imported here) with `@Optional()`.
 * The completed-booking observer is the fast path; the nightly `rewards.reconcile` (RewardsHandlers) is the durable one.
 */
@Global()
@Module({
  imports: [
    RewardsDataModule,
    BookingsModule,
    NotificationsModule,
    IdentityDataModule,
    AuthModule,
    // BONUS_PORT (milestone bonuses). Injected @Optional, so a build without payouts still runs.
    PayoutsModule,
  ],
  controllers: [MeRewardsController, PanditRewardsController, RewardsAdminController],
  providers: [
    LoyaltyService,
    { provide: LOYALTY_PORT, useExisting: LoyaltyService },
    MilestonesService,
    ReferralService,
    RewardsCompletionService,
    RewardsAdminService,
    RewardsHandlers,
    AdminAuditInterceptor,
  ],
  exports: [LOYALTY_PORT, RewardsDataModule, RewardsHandlers],
})
export class RewardsModule implements OnModuleInit {
  constructor(
    private readonly observers: TransitionObservers,
    private readonly completion: RewardsCompletionService,
  ) {}

  onModuleInit(): void {
    this.observers.register((n) => this.completion.onTransition(n));
  }
}
