import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { BookingsModule } from '../bookings/bookings.module.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { ChatDataModule } from '../chat/chat-data.module.js';
import { IdentityDataModule } from '../users/identity-data.module.js';
import { DrizzleTrustRepository } from './drizzle/drizzle-trust.repository.js';
import { TrustAdminController } from './trust-admin.controller.js';
import { TrustService } from './trust.service.js';
import { TRUST_REPOSITORY } from './trust.repository.js';

/** Trust flags and the admin review endpoints. ChatModule feeds it; it never depends on ChatModule. */
@Module({
  imports: [AuthModule, BookingsModule, ChatDataModule, IdentityDataModule],
  controllers: [TrustAdminController],
  providers: [
    { provide: TRUST_REPOSITORY, useClass: DrizzleTrustRepository },
    TrustService,
    AdminAuditInterceptor,
  ],
  exports: [TrustService, TRUST_REPOSITORY],
})
export class TrustModule {}
