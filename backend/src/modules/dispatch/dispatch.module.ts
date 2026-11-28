import { Module } from '@nestjs/common';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { AuthModule } from '../auth/auth.module.js';
import { BookingsModule } from '../bookings/bookings.module.js';
import { CatalogDataModule } from '../catalog/catalog-data.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { IdentityDataModule } from '../users/identity-data.module.js';
import { AdminDispatchController, AdminOtpController } from './admin-dispatch.controller.js';
import { AdminDispatchService } from './admin-dispatch.service.js';
import { DispatchDataModule } from './dispatch-data.module.js';
import { DispatchHandlers } from './dispatch.handlers.js';
import { DispatchLifecycleService } from './dispatch-lifecycle.service.js';
import { DispatchService } from './dispatch.service.js';
import { DoorOtpService } from './door-otp.service.js';
import { JobViewService } from './job-view.service.js';
import { PanditJobsController } from './pandit-jobs.controller.js';
import { PanditJobsService } from './pandit-jobs.service.js';

/** Dispatch core (slice 6a): matching and offers, the pandit Jobs API, the door OTP and the admin dispatch routes. */
@Module({
  imports: [
    DispatchDataModule,
    BookingsModule,
    CatalogDataModule,
    IdentityDataModule,
    AuthModule,
    NotificationsModule,
  ],
  controllers: [PanditJobsController, AdminDispatchController, AdminOtpController],
  providers: [
    DoorOtpService,
    JobViewService,
    DispatchService,
    DispatchLifecycleService,
    PanditJobsService,
    AdminDispatchService,
    DispatchHandlers,
    AdminAuditInterceptor,
  ],
  exports: [DispatchService, DispatchHandlers, DoorOtpService],
})
export class DispatchModule {}
