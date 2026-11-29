import { Module } from '@nestjs/common';
import { ENV } from '../../config/config.module.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { AuthModule } from '../auth/auth.module.js';
import { FirebaseAdminService } from '../auth/firebase-admin.service.js';
import { BookingsModule } from '../bookings/bookings.module.js';
import { createEmailSender } from '../bookings/email/create-email-sender.js';
import { EMAIL_SENDER } from '../bookings/email/email-sender.js';
import { createInvoiceStorage } from '../bookings/invoices/create-invoice-storage.js';
import { INVOICE_STORAGE } from '../bookings/invoices/invoice-storage.js';
import { ChadawaModule } from '../chadawa/chadawa.module.js';
import { createFirebaseAccountAdmin } from '../hiring/hiring.module.js';
import { FIREBASE_ACCOUNT_ADMIN } from '../hiring/firebase/firebase-account-admin.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { SettlementsDataModule } from '../settlements/settlements-data.module.js';
import { TemplePujasModule } from '../temple-pujas/temple-pujas.module.js';
import { TemplesModule } from '../temples/temples.module.js';
import { IdentityDataModule } from '../users/identity-data.module.js';
import { TemplePortalAdminController } from './temple-portal-admin.controller.js';
import { TemplePortalAccountService } from './temple-portal-account.service.js';
import { TemplePortalDataModule } from './temple-portal-data.module.js';
import { TemplePortalDecisionsService } from './temple-portal-decisions.service.js';
import { TemplePortalExportService } from './temple-portal-export.service.js';
import { TemplePortalJobs } from './temple-portal-jobs.service.js';
import { TemplePortalReadService } from './temple-portal-read.service.js';
import { TemplePortalRequestsService } from './temple-portal-requests.service.js';
import { TemplePortalStatsService } from './temple-portal-stats.service.js';
import { TemplePortalController } from './temple-portal.controller.js';
import { TemplePortalHandlers } from './temple-portal.handlers.js';
import { TempleScopeGuard } from './temple-scope.guard.js';

/**
 * The temple portal (docs/TEMPLE_PORTAL_CONTRACT.md): admin-issued temple logins with a membership of ONE temple, the stats
 * and lists of that temple, the decisions it takes directly, and the requests an admin approves. It reuses the temples,
 * chadawa and temple-puja repositories and admin services (the same business rules and audit rows), the Phase 7b settlement
 * rows, the refund service, and the hiring module's Firebase account admin (the same temporary-password flow as pandits).
 */
@Module({
  imports: [
    TemplePortalDataModule,
    TemplesModule,
    ChadawaModule,
    TemplePujasModule,
    SettlementsDataModule,
    NotificationsModule,
    BookingsModule,
    IdentityDataModule,
    AuthModule,
  ],
  controllers: [TemplePortalController, TemplePortalAdminController],
  providers: [
    // Receipts live in the private invoices bucket (same wiring as ChadawaModule).
    { provide: INVOICE_STORAGE, inject: [ENV], useFactory: createInvoiceStorage },
    { provide: EMAIL_SENDER, inject: [ENV], useFactory: createEmailSender },
    {
      provide: FIREBASE_ACCOUNT_ADMIN,
      inject: [ENV, FirebaseAdminService],
      useFactory: createFirebaseAccountAdmin,
    },
    TempleScopeGuard,
    TemplePortalStatsService,
    TemplePortalReadService,
    TemplePortalDecisionsService,
    TemplePortalRequestsService,
    TemplePortalExportService,
    TemplePortalAccountService,
    TemplePortalJobs,
    TemplePortalHandlers,
    AdminAuditInterceptor,
  ],
  // The worker module registers TemplePortalHandlers (src/workers/workers.module.ts).
  exports: [TemplePortalDataModule, TemplePortalHandlers],
})
export class TemplePortalModule {}
