import { Module } from '@nestjs/common';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { AuthModule } from '../auth/auth.module.js';
import { BookingsModule } from '../bookings/bookings.module.js';
import { CatalogDataModule } from '../catalog/catalog-data.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { TemplesModule } from '../temples/temples.module.js';
import { IdentityDataModule } from '../users/identity-data.module.js';
import { TempleBookingEventHandler } from './temple-booking-event.handler.js';
import { TempleBookingJobs } from './temple-booking-jobs.service.js';
import { TempleBookingPaymentStore } from './temple-booking-payment.store.js';
import { TempleBookingRefundService } from './temple-booking-refund.service.js';
import { TempleBookingsAdminService } from './temple-bookings-admin.service.js';
import { TempleBookingsController } from './temple-bookings.controller.js';
import { TempleBookingsService } from './temple-bookings.service.js';
import {
  AdminTempleBookingsController,
  TemplePujaSlotsAdminController,
  TemplePujasAdminController,
} from './temple-pujas-admin.controller.js';
import { TemplePujasAdminService } from './temple-pujas-admin.service.js';
import { TemplePujasDataModule } from './temple-pujas-data.module.js';
import { TemplePujasPublicController } from './temple-pujas-public.controller.js';
import { TemplePujasPublicService } from './temple-pujas-public.service.js';
import { TemplePujaHandlers } from './temple-pujas.handlers.js';
import { ShortPublicCacheInterceptor } from './short-public-cache.interceptor.js';

/**
 * Temple pujas (slice 7b): the calendar (pujas and slots), booking with a 15-minute seat hold, payment through the shared
 * split path (price minus commission to the temple), the stream / recording links for the booker only, admin cancel and
 * refund (reversal first), and the webhook ownership of its orders and transfers. Uses slice 7a only through
 * `SplitPaymentService`, `TEMPLES_REPOSITORY` and `TempleOrderEventRegistry`.
 */
@Module({
  imports: [
    TemplePujasDataModule,
    TemplesModule,
    BookingsModule,
    CatalogDataModule,
    NotificationsModule,
    IdentityDataModule,
    AuthModule,
  ],
  controllers: [
    TemplePujasPublicController,
    TempleBookingsController,
    TemplePujasAdminController,
    TemplePujaSlotsAdminController,
    AdminTempleBookingsController,
  ],
  providers: [
    TemplePujasPublicService,
    TemplePujasAdminService,
    TempleBookingsService,
    TempleBookingsAdminService,
    TempleBookingPaymentStore,
    TempleBookingRefundService,
    TempleBookingJobs,
    TempleBookingEventHandler,
    TemplePujaHandlers,
    ShortPublicCacheInterceptor,
    AdminAuditInterceptor,
  ],
  // The worker module registers TemplePujaHandlers (src/workers/workers.module.ts).
  // The admin service and the refund service are reused by the temple portal (approved puja requests, slot cancel refunds).
  exports: [
    TemplePujasDataModule,
    TemplePujaHandlers,
    TemplePujasAdminService,
    TempleBookingRefundService,
  ],
})
export class TemplePujasModule {}
