import { Module } from '@nestjs/common';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { AuthModule } from '../auth/auth.module.js';
import { createImageStorage } from '../catalog/catalog.module.js';
import { CatalogDataModule } from '../catalog/catalog-data.module.js';
import { IMAGE_STORAGE } from '../catalog/storage/image-storage.js';
import { DispatchDataModule } from '../dispatch/dispatch-data.module.js';
import { IdentityDataModule } from '../users/identity-data.module.js';
import { AdminBookingsService } from './admin-bookings.service.js';
import { BookingCancellationService } from './booking-cancellation.service.js';
import { BookingQuoteService } from './booking-quote.service.js';
import { CreditNoteService } from './credit-notes/credit-note.service.js';
import { createEmailSender } from './email/create-email-sender.js';
import { BookingMailer } from './email/booking-mailer.js';
import { EMAIL_SENDER } from './email/email-sender.js';
import { createInvoiceStorage } from './invoices/create-invoice-storage.js';
import { InvoiceService } from './invoices/invoice.service.js';
import { INVOICE_STORAGE } from './invoices/invoice-storage.js';
import { ReconciliationController } from './reconciliation/reconciliation.controller.js';
import { ReconciliationService } from './reconciliation/reconciliation.service.js';
import { AdminRefundsService } from './refunds/admin-refunds.service.js';
import { RefundCompletion } from './refunds/refund-completion.service.js';
import { RefundProcessor } from './refunds/refund-processor.service.js';
import { RefundPolicyController } from './refunds/refund-policy.controller.js';
import { AdminRefundsController } from './refunds/refunds-admin.controller.js';
import { BookingTransitions } from './booking-transitions.service.js';
import { TransitionObservers } from './transition-observers.js';
import { BookingViewService } from './booking-view.service.js';
import { AdminBookingsController } from './bookings-admin.controller.js';
import { BookingsController } from './bookings.controller.js';
import { BookingsDataModule } from './bookings-data.module.js';
import { BookingsService } from './bookings.service.js';
import { BOOKING_CLOCK, systemClock } from './clock.js';
import { AdminPaymentsController } from './payments/admin-payments.controller.js';
import { AdminPaymentsService } from './payments/admin-payments.service.js';
import { createPaymentProvider } from './payments/create-payment-provider.js';
import { FakePaymentsController } from './payments/fake-payments.controller.js';
import { PAYMENT_PROVIDER } from './payments/payment-provider.js';
import { PaymentsController } from './payments/payments.controller.js';
import { PaymentWebhookProcessor } from './payments/payment-webhook.processor.js';
import { PaymentWebhookService } from './payments/payment-webhook.service.js';
import { PaymentsService } from './payments/payments.service.js';
import { REFUND_EVENT_HANDLERS, RefundEventRegistry } from './payments/refund-event-handler.js';
import { PayoutEventRegistry } from './payments/payout-events.js';
import { SubscriptionEventRegistry } from './payments/subscription-events.js';
import { TempleOrderEventRegistry } from './payments/temple-order-events.js';
import { WebhooksController } from './payments/webhooks.controller.js';
import { PricingAdminController } from './pricing-admin.controller.js';
import { PricingAdminService } from './pricing-admin.service.js';
import { SellerProfileController } from './seller/seller-profile.controller.js';
import { SellerProfileService } from './seller/seller-profile.service.js';
import { SlotAvailabilityService } from './slots/slot-availability.service.js';

@Module({
  imports: [
    BookingsDataModule,
    CatalogDataModule,
    IdentityDataModule,
    AuthModule,
    DispatchDataModule,
  ],
  controllers: [
    // Before BookingsController: `/bookings/refund-policy` must not be captured by `/bookings/:id`.
    RefundPolicyController,
    BookingsController,
    FakePaymentsController,
    PaymentsController,
    WebhooksController,
    AdminPaymentsController,
    AdminBookingsController,
    AdminRefundsController,
    ReconciliationController,
    PricingAdminController,
    SellerProfileController,
  ],
  providers: [
    { provide: BOOKING_CLOCK, useValue: systemClock },
    {
      provide: PAYMENT_PROVIDER,
      inject: [ENV],
      useFactory: (env: Env) => createPaymentProvider(env),
    },
    // Booking pages show the puja image: same public R2 URL rules as the catalog.
    { provide: IMAGE_STORAGE, inject: [ENV], useFactory: createImageStorage },
    { provide: INVOICE_STORAGE, inject: [ENV], useFactory: createInvoiceStorage },
    { provide: EMAIL_SENDER, inject: [ENV], useFactory: createEmailSender },
    TransitionObservers,
    BookingTransitions,
    BookingQuoteService,
    SlotAvailabilityService,
    BookingViewService,
    BookingCancellationService,
    BookingsService,
    PaymentsService,
    PaymentWebhookService,
    PaymentWebhookProcessor,
    RefundCompletion,
    // The webhook processor calls these after it marked a refund processed/failed (slice 5b extension point).
    {
      provide: REFUND_EVENT_HANDLERS,
      inject: [RefundCompletion],
      useFactory: (completion: RefundCompletion) => [completion],
    },
    RefundEventRegistry,
    // Phase 7: temple chadawa / temple puja orders and Route events; their modules register a handler at start-up.
    TempleOrderEventRegistry,
    // Phase 8c: `subscription.*` events; the subscriptions module registers a handler at start-up.
    SubscriptionEventRegistry,
    // Phase 9b: `payout.*` events; the payouts module registers a handler at start-up.
    PayoutEventRegistry,
    RefundProcessor,
    AdminRefundsService,
    InvoiceService,
    CreditNoteService,
    SellerProfileService,
    BookingMailer,
    ReconciliationService,
    AdminPaymentsService,
    AdminBookingsService,
    PricingAdminService,
    AdminAuditInterceptor,
  ],
  // The worker module (src/workers) builds on these.
  exports: [
    BookingsDataModule,
    TransitionObservers,
    BookingTransitions,
    PaymentsService,
    PaymentWebhookProcessor,
    TempleOrderEventRegistry,
    SubscriptionEventRegistry,
    PayoutEventRegistry,
    RefundProcessor,
    InvoiceService,
    CreditNoteService,
    SellerProfileService,
    BookingMailer,
    ReconciliationService,
    PAYMENT_PROVIDER,
    BOOKING_CLOCK,
  ],
})
export class BookingsModule {}
