import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PanditsModule } from '../pandits/pandits.module.js';
import { IdentityDataModule } from '../users/identity-data.module.js';
import { ACCOUNT_DELETION_REPOSITORY } from './account-deletion.repository.js';
import { AccountDeletionService } from './account-deletion.service.js';
import { AccountController } from './account.controller.js';
import { DrizzleAccountDeletionRepository } from './drizzle/drizzle-account-deletion.repository.js';
import { FirebaseIdentityRevoker, IDENTITY_REVOKER } from './identity-revoker.js';

/** `DELETE /me`. Tokens are overridable in tests; PRIVATE_FILE_STORAGE is optional (KYC cleanup is best effort). */
@Module({
  imports: [AuthModule, IdentityDataModule, PanditsModule],
  controllers: [AccountController],
  providers: [
    { provide: ACCOUNT_DELETION_REPOSITORY, useClass: DrizzleAccountDeletionRepository },
    { provide: IDENTITY_REVOKER, useClass: FirebaseIdentityRevoker },
    AccountDeletionService,
  ],
})
export class AccountModule {}
