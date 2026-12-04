import { Global, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { BookingsModule } from '../bookings/bookings.module.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { ChatDataModule } from '../chat/chat-data.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { PanditsDataModule } from '../pandits/pandits-data.module.js';
import { PanditsModule } from '../pandits/pandits.module.js';
import { IdentityDataModule } from '../users/identity-data.module.js';
import { DrizzleTrustOpsRepository } from './drizzle/drizzle-trust-ops.repository.js';
import { DrizzleTrustRepository } from './drizzle/drizzle-trust.repository.js';
import { MysteryShopService } from './mystery-shop.service.js';
import { PanditPenaltiesController } from './pandit-penalties.controller.js';
import { PenaltyService } from './penalty.service.js';
import { TRUST_FLAG_PORT } from './trust-flag.port.js';
import { TrustFlagsService } from './trust-flags.service.js';
import { TRUST_OPS_REPOSITORY } from './trust-ops.repository.js';
import { TrustAnomalyService } from './trust-anomaly.service.js';
import { TrustAdminController } from './trust-admin.controller.js';
import { TrustHandlers } from './trust.handlers.js';
import { TrustOpsAdminController } from './trust-ops-admin.controller.js';
import { TrustRulesService } from './trust-rules.service.js';
import { TrustService } from './trust.service.js';
import { TRUST_REPOSITORY } from './trust.repository.js';

/**
 * Trust flags, the admin review endpoints and trust v1 (anomaly jobs, mystery shops, penalty ladder). ChatModule feeds it;
 * it never depends on ChatModule. Provides and exports TRUST_FLAG_PORT (9a review calls raise flags through it).
 * DEDUCTION_PORT (9b) is consumed @Optional and, failing that, looked up lazily through ModuleRef (strict: false), so this
 * module does not import payouts; until 9b is wired a penalty's deduction waits for the hourly reconcile job.
 * @Global because 9a's ReviewCallsService looks TRUST_FLAG_PORT up with @Optional @Inject and does NOT import this module:
 * without it the port resolved to undefined and review-call flags were silently never raised (found by the live E2E).
 */
@Global()
@Module({
  imports: [
    AuthModule,
    BookingsModule,
    ChatDataModule,
    IdentityDataModule,
    PanditsDataModule,
    PanditsModule,
    NotificationsModule,
  ],
  controllers: [TrustAdminController, TrustOpsAdminController, PanditPenaltiesController],
  providers: [
    { provide: TRUST_REPOSITORY, useClass: DrizzleTrustRepository },
    { provide: TRUST_OPS_REPOSITORY, useClass: DrizzleTrustOpsRepository },
    TrustService,
    TrustFlagsService,
    { provide: TRUST_FLAG_PORT, useExisting: TrustFlagsService },
    TrustRulesService,
    TrustAnomalyService,
    MysteryShopService,
    PenaltyService,
    TrustHandlers,
    AdminAuditInterceptor,
  ],
  exports: [TrustService, TRUST_REPOSITORY, TRUST_FLAG_PORT, TrustHandlers],
})
export class TrustModule {}
