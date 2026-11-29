import { Module } from '@nestjs/common';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { AuthModule } from '../auth/auth.module.js';
import { BookingsModule } from '../bookings/bookings.module.js';
import { createEmailSender } from '../bookings/email/create-email-sender.js';
import { EMAIL_SENDER } from '../bookings/email/email-sender.js';
import { ENTITLEMENT_SERVICE } from '../library/entitlement.js';
import { IdentityDataModule } from '../users/identity-data.module.js';
import { PremiumEntitlementService } from './entitlement.service.js';
import { FakeSubscriptionsController } from './fake-subscriptions.controller.js';
import { createSubscriptionProvider } from './provider/create-subscription-provider.js';
import { SUBSCRIPTION_PROVIDER } from './provider/subscription-provider.js';
import { SubscriptionsEventHandler } from './subscription-event.handler.js';
import { SubscriptionReceiptService } from './subscription-receipt.service.js';
import { SubscriptionSyncService } from './subscription-sync.service.js';
import {
  SubscriptionsAdminController,
  PremiumGrantsAdminController,
} from './subscriptions-admin.controller.js';
import { SubscriptionsAdminService } from './subscriptions-admin.service.js';
import { SubscriptionsDataModule } from './subscriptions-data.module.js';
import {
  SubscriptionPlansController,
  SubscriptionsController,
} from './subscriptions.controller.js';
import { SubscriptionsHandlers } from './subscriptions.handlers.js';
import { SubscriptionsService } from './subscriptions.service.js';

/**
 * Premium subscriptions (slice 8c): Razorpay Subscriptions behind `SUBSCRIPTION_PROVIDER`, plans and admin sync, the
 * customer flow (create / verify hint / cancel / me / charges), `subscription.*` events plugged into the EXISTING webhook
 * processor through `SubscriptionEventRegistry` (no second endpoint), the hourly reconcile, and the real
 * `ENTITLEMENT_SERVICE` for the library (slice 8b). Importing this module (it exports `ENTITLEMENT_SERVICE`) is all the
 * library needs.
 */
@Module({
  imports: [SubscriptionsDataModule, BookingsModule, IdentityDataModule, AuthModule],
  controllers: [
    // `plans` and `me` before the `:id` routes of SubscriptionsController; `fake` is dev only.
    SubscriptionPlansController,
    SubscriptionsController,
    FakeSubscriptionsController,
    SubscriptionsAdminController,
    PremiumGrantsAdminController,
  ],
  providers: [
    {
      provide: SUBSCRIPTION_PROVIDER,
      inject: [ENV],
      useFactory: (env: Env) => createSubscriptionProvider(env),
    },
    { provide: EMAIL_SENDER, inject: [ENV], useFactory: createEmailSender },
    SubscriptionSyncService,
    SubscriptionsService,
    SubscriptionsAdminService,
    SubscriptionReceiptService,
    SubscriptionsEventHandler,
    SubscriptionsHandlers,
    PremiumEntitlementService,
    { provide: ENTITLEMENT_SERVICE, useExisting: PremiumEntitlementService },
    AdminAuditInterceptor,
  ],
  // The worker module registers SubscriptionsHandlers (src/workers/workers.module.ts).
  exports: [SubscriptionsDataModule, SubscriptionsHandlers, ENTITLEMENT_SERVICE],
})
export class SubscriptionsModule {}
