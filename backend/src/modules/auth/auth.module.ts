import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { IdentityDataModule } from '../users/identity-data.module.js';
import { AuthGuard } from './auth.guard.js';
import { ClaimsService } from './claims.service.js';
import { PhoneVerificationService } from './phone-verification.service.js';
import { FirebaseAdminService } from './firebase-admin.service.js';
import { PermissionsGuard } from './permissions.guard.js';
import { RolesGuard } from './roles.guard.js';
import { CLAIMS_WRITER, TOKEN_VERIFIER } from './token-verifier.js';

/**
 * Global default-deny authentication plus role checks. Guard order matters: AuthGuard must run
 * before RolesGuard, which runs before PermissionsGuard (Nest runs APP_GUARDs in registration order). Register this module AFTER
 * the throttler so unauthenticated floods are rate limited first.
 */
@Module({
  imports: [IdentityDataModule],
  providers: [
    FirebaseAdminService,
    { provide: TOKEN_VERIFIER, useExisting: FirebaseAdminService },
    { provide: CLAIMS_WRITER, useExisting: FirebaseAdminService },
    ClaimsService,
    PhoneVerificationService,
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
  exports: [
    ClaimsService,
    PhoneVerificationService,
    FirebaseAdminService,
    TOKEN_VERIFIER,
    CLAIMS_WRITER,
  ],
})
export class AuthModule {}
