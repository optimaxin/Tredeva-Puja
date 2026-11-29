import { Module } from '@nestjs/common';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { AuthModule } from '../auth/auth.module.js';
import { BookingsModule } from '../bookings/bookings.module.js';
import { PAYMENT_PROVIDER, type PaymentProvider } from '../bookings/payments/payment-provider.js';
import { createFileStorage } from '../pandits/pandits.module.js';
import { PRIVATE_FILE_STORAGE } from '../pandits/storage/private-file-storage.js';
import { IdentityDataModule } from '../users/identity-data.module.js';
import { createRouteProvider } from './route/create-route-provider.js';
import { ROUTE_PROVIDER } from './route/route-provider.js';
import { SplitPaymentService } from './split/split-payment.service.js';
import { TempleLinkedAccountService } from './temple-linked-account.service.js';
import { TempleOnboardingService } from './temple-onboarding.service.js';
import { TemplesAdminController } from './temples-admin.controller.js';
import { TemplesAdminService } from './temples-admin.service.js';
import { TemplesDataModule } from './temples-data.module.js';
import { TemplesEventHandler } from './temples-event.handler.js';
import { TemplesPublicController } from './temples-public.controller.js';
import { TemplesPublicService } from './temples-public.service.js';

/**
 * Temples (slice 7a): the public directory, admin onboarding (trust document, bank, video, Razorpay Route linked account),
 * and the shared split-payment path (`SplitPaymentService`, `ROUTE_PROVIDER`) that chadawa and, in slice 7b, temple-puja
 * bookings build on. Importing this module gives 7b `TEMPLES_REPOSITORY` (the `bookable_temples` rule),
 * `SplitPaymentService` and `ROUTE_PROVIDER`; the webhook registry is `TempleOrderEventRegistry` from BookingsModule.
 */
@Module({
  imports: [TemplesDataModule, BookingsModule, IdentityDataModule, AuthModule],
  controllers: [TemplesPublicController, TemplesAdminController],
  providers: [
    {
      provide: ROUTE_PROVIDER,
      inject: [ENV, PAYMENT_PROVIDER],
      useFactory: (env: Env, payments: PaymentProvider) => createRouteProvider(env, payments),
    },
    // Trust documents live in the same private bucket as pandit KYC files (key prefix temples/<id>/).
    { provide: PRIVATE_FILE_STORAGE, inject: [ENV], useFactory: createFileStorage },
    SplitPaymentService,
    TemplesPublicService,
    TemplesAdminService,
    TempleOnboardingService,
    TempleLinkedAccountService,
    TemplesEventHandler,
    AdminAuditInterceptor,
  ],
  // `TemplesAdminService` is reused by the temple portal to apply an approved profile change.
  exports: [
    TemplesDataModule,
    SplitPaymentService,
    ROUTE_PROVIDER,
    TempleLinkedAccountService,
    TemplesAdminService,
  ],
})
export class TemplesModule {}
