import { Module, OnModuleInit } from '@nestjs/common';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { AuthModule } from '../auth/auth.module.js';
import { BookingsModule } from '../bookings/bookings.module.js';
import { TransitionObservers } from '../bookings/transition-observers.js';
import { IdentityDataModule } from '../users/identity-data.module.js';
import { PanditEarningsController } from './pandit-earnings.controller.js';
import { PayoutWebhookHandler } from './payout-webhook.handler.js';
import { BONUS_PORT, DEDUCTION_PORT } from './payout-ports.js';
import { PayoutsAdminController } from './payouts-admin.controller.js';
import { PayoutsDataModule } from './payouts-data.module.js';
import { PayoutsHandlers } from './payouts.handlers.js';
import { PayoutsService } from './payouts.service.js';
import { createPayoutProvider } from './provider/create-payout-provider.js';
import { PAYOUT_PROVIDER } from './provider/payout-provider.js';

/**
 * Pandit payouts (slice 9b): earnings at completion, the hold, the double-entry ledger, weekly draft batches that an admin
 * approves, RazorpayX payouts behind `PAYOUT_PROVIDER`, deductions and bonuses. Provides `DEDUCTION_PORT` (trust penalties)
 * and `BONUS_PORT` (reward milestones). `payout.*` webhook events plug into the existing Razorpay webhook through
 * `PayoutEventRegistry`. The worker module registers `PayoutsHandlers` (src/workers/workers.module.ts).
 */
@Module({
  imports: [PayoutsDataModule, BookingsModule, AuthModule, IdentityDataModule],
  controllers: [PanditEarningsController, PayoutsAdminController],
  providers: [
    {
      provide: PAYOUT_PROVIDER,
      inject: [ENV],
      useFactory: (env: Env) => createPayoutProvider(env),
    },
    PayoutsService,
    { provide: DEDUCTION_PORT, useExisting: PayoutsService },
    { provide: BONUS_PORT, useExisting: PayoutsService },
    PayoutWebhookHandler,
    PayoutsHandlers,
    AdminAuditInterceptor,
  ],
  exports: [PayoutsDataModule, PayoutsHandlers, PayoutsService, DEDUCTION_PORT, BONUS_PORT],
})
export class PayoutsModule implements OnModuleInit {
  constructor(
    private readonly observers: TransitionObservers,
    private readonly payouts: PayoutsService,
  ) {}

  onModuleInit(): void {
    // Best effort and fast; the outbox topic `earning.create` and the hourly reconcile are the durable paths.
    this.observers.register(async (n) => {
      if (n.event === 'complete') await this.payouts.createEarning(n.bookingId);
      else if (n.event === 'refund_completed') await this.payouts.applyRefund(n.bookingId);
    });
  }
}
