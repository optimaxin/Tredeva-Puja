import { Logger, Module } from '@nestjs/common';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { AuthModule } from '../auth/auth.module.js';
import { IdentityDataModule } from '../users/identity-data.module.js';
import { AdminContentService } from './admin-content.service.js';
import { AdminPoliciesController, AdminTrainingController } from './admin-content.controller.js';
import { AdminPanditsController } from './admin-pandits.controller.js';
import { AdminPanditsService } from './admin-pandits.service.js';
import {
  FUND_ACCOUNT_VALIDATOR,
  UnverifiedFundAccountValidator,
} from './bank/fund-account-validator.js';
import { LocaleService } from './locale.js';
import { PanditApplicationController } from './pandit-application.controller.js';
import { PanditApplicationService } from './pandit-application.service.js';
import { PanditAvailabilityController } from './pandit-availability.controller.js';
import { PanditAvailabilityService } from './pandit-availability.service.js';
import { PanditTrainingController } from './pandit-training.controller.js';
import { PanditTrainingService } from './pandit-training.service.js';
import { PanditVerificationService } from './pandit-verification.service.js';
import { PanditsDataModule } from './pandits-data.module.js';
import {
  NotConfiguredFileStorage,
  PRIVATE_FILE_STORAGE,
  type PrivateFileStorage,
} from './storage/private-file-storage.js';
import { SupabaseFileStorage } from './storage/supabase-file-storage.js';
import { PanditViewService } from './view.service.js';

export function createFileStorage(env: Env): PrivateFileStorage {
  if (env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
    return new SupabaseFileStorage(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, env.KYC_BUCKET);
  }
  // Only reachable in APP_ENV=dev: staging/prod fail at boot without these (env validation).
  new Logger('PanditsModule').warn(
    'SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set: KYC document uploads answer 503 STORAGE_NOT_CONFIGURED',
  );
  return new NotConfiguredFileStorage();
}

@Module({
  imports: [PanditsDataModule, IdentityDataModule, AuthModule],
  controllers: [
    PanditApplicationController,
    PanditAvailabilityController,
    PanditTrainingController,
    AdminPanditsController,
    AdminTrainingController,
    AdminPoliciesController,
  ],
  providers: [
    { provide: PRIVATE_FILE_STORAGE, inject: [ENV], useFactory: createFileStorage },
    { provide: FUND_ACCOUNT_VALIDATOR, useClass: UnverifiedFundAccountValidator },
    LocaleService,
    PanditViewService,
    PanditApplicationService,
    PanditAvailabilityService,
    PanditTrainingService,
    PanditVerificationService,
    AdminPanditsService,
    AdminContentService,
    AdminAuditInterceptor,
  ],
  // Phase 9c: trust penalties suspend/deactivate through the verification state machine.
  exports: [PanditVerificationService, PRIVATE_FILE_STORAGE],
})
export class PanditsModule {}
