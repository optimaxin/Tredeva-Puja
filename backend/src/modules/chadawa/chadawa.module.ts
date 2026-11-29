import { Module } from '@nestjs/common';
import { ENV } from '../../config/config.module.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { AuthModule } from '../auth/auth.module.js';
import { BookingsModule } from '../bookings/bookings.module.js';
import { createEmailSender } from '../bookings/email/create-email-sender.js';
import { EMAIL_SENDER } from '../bookings/email/email-sender.js';
import { createInvoiceStorage } from '../bookings/invoices/create-invoice-storage.js';
import { INVOICE_STORAGE } from '../bookings/invoices/invoice-storage.js';
import { TemplesModule } from '../temples/temples.module.js';
import { IdentityDataModule } from '../users/identity-data.module.js';
import { ChadawaDataModule } from './chadawa-data.module.js';
import {
  AdminChadawaController,
  ChadawaConfigController,
  TempleOfferingsAdminController,
} from './chadawa-admin.controller.js';
import { ChadawaAdminService } from './chadawa-admin.service.js';
import { ChadawaConfigService } from './chadawa-config.service.js';
import { ChadawaEventHandler } from './chadawa-event.handler.js';
import { ChadawaOfferingsAdminService } from './chadawa-offerings-admin.service.js';
import { ChadawaPaymentStore } from './chadawa-payment.store.js';
import { ChadawaReceiptService } from './chadawa-receipt.service.js';
import { ChadawaReconciliationService } from './chadawa-reconciliation.service.js';
import { ChadawaRefundService } from './chadawa-refund.service.js';
import { ChadawaTransferService } from './chadawa-transfer.service.js';
import { ChadawaController, ChadawaPublicController } from './chadawa.controller.js';
import { ChadawaHandlers } from './chadawa.handlers.js';
import { ChadawaService } from './chadawa.service.js';

/**
 * Chadawa (slice 7a): offerings, quote with the convenience fee, pay (one transfer = the whole offering), verify, the
 * webhook ownership of its orders and transfers, receipts, My Offerings, admin refund (reversal first) and the hourly pass.
 */
@Module({
  imports: [ChadawaDataModule, TemplesModule, BookingsModule, IdentityDataModule, AuthModule],
  controllers: [
    ChadawaPublicController,
    ChadawaController,
    // `config` before `:id`.
    ChadawaConfigController,
    TempleOfferingsAdminController,
    AdminChadawaController,
  ],
  providers: [
    // Receipts are stored in the private invoices bucket under their own prefix (chadawa-receipts/).
    { provide: INVOICE_STORAGE, inject: [ENV], useFactory: createInvoiceStorage },
    { provide: EMAIL_SENDER, inject: [ENV], useFactory: createEmailSender },
    ChadawaConfigService,
    ChadawaPaymentStore,
    ChadawaService,
    ChadawaReceiptService,
    ChadawaRefundService,
    ChadawaTransferService,
    ChadawaReconciliationService,
    ChadawaAdminService,
    ChadawaOfferingsAdminService,
    ChadawaEventHandler,
    ChadawaHandlers,
    AdminAuditInterceptor,
  ],
  // The worker module registers ChadawaHandlers (src/workers/workers.module.ts).
  // `ChadawaOfferingsAdminService` is reused by the temple portal to apply an approved offering request.
  exports: [ChadawaDataModule, ChadawaHandlers, ChadawaOfferingsAdminService],
})
export class ChadawaModule {}
