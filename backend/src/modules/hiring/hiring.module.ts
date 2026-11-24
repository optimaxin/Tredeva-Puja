import { Logger, Module } from '@nestjs/common';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { AuthModule } from '../auth/auth.module.js';
import { FirebaseAdminService } from '../auth/firebase-admin.service.js';
import { createFileStorage } from '../pandits/pandits.module.js';
import { PRIVATE_FILE_STORAGE } from '../pandits/storage/private-file-storage.js';
import { IdentityDataModule } from '../users/identity-data.module.js';
import { UsersModule } from '../users/users.module.js';
import {
  CAPTCHA_VERIFIER,
  NoopCaptchaVerifier,
  TurnstileCaptchaVerifier,
  type CaptchaVerifier,
} from './captcha.js';
import { DrizzleHiringRepository } from './drizzle/drizzle-hiring.repository.js';
import {
  AdminSdkAccountAdmin,
  FIREBASE_ACCOUNT_ADMIN,
  NotConfiguredAccountAdmin,
  RestSignUpAccountAdmin,
  type FirebaseAccountAdmin,
} from './firebase/firebase-account-admin.js';
import { HiringAccountService } from './hiring-account.service.js';
import { AdminHiringController } from './hiring-admin.controller.js';
import { HiringAdminService } from './hiring-admin.service.js';
import { HiringApplicantService } from './hiring-applicant.service.js';
import { HiringPublicController } from './hiring-public.controller.js';
import { HiringTokenGuard } from './hiring-token.guard.js';
import { HiringViewService } from './hiring-view.service.js';
import { HiringWorkflowService } from './hiring-workflow.service.js';
import { MePasswordController } from './me-password.controller.js';
import { PasswordChangedService } from './password-changed.service.js';
import { HIRING_REPOSITORY } from './repositories/hiring.repository.js';

export function createCaptchaVerifier(env: Env): CaptchaVerifier {
  if (env.TURNSTILE_SECRET_KEY) return new TurnstileCaptchaVerifier(env.TURNSTILE_SECRET_KEY);
  new Logger('HiringModule').warn(
    'TURNSTILE_SECRET_KEY not set: the public hiring form has no bot check (rate limits and the honeypot still apply)',
  );
  return new NoopCaptchaVerifier();
}

/**
 * Picks how pandit logins are created: the Admin SDK when it is really available (service account
 * or emulator); in dev only, the Identity Toolkit REST sign-up with FIREBASE_WEB_API_KEY; otherwise
 * every account call answers 503 AUTH_NOT_CONFIGURED. The env schema already refuses the web API key
 * outside APP_ENV=dev, and it is re-checked here.
 */
export function createFirebaseAccountAdmin(
  env: Env,
  firebase: FirebaseAdminService,
): FirebaseAccountAdmin {
  const auth = firebase.adminAuth();
  if (auth) return new AdminSdkAccountAdmin(auth);
  if (env.FIREBASE_WEB_API_KEY && env.APP_ENV === 'dev' && env.NODE_ENV !== 'production') {
    new Logger('HiringModule').warn(
      'No service account: DEV FALLBACK creating pandit logins through the Identity Toolkit sign-up endpoint (no password-reset, no password-change verification).',
    );
    return new RestSignUpAccountAdmin(env.FIREBASE_WEB_API_KEY);
  }
  return new NotConfiguredAccountAdmin();
}

@Module({
  imports: [IdentityDataModule, AuthModule, UsersModule],
  controllers: [HiringPublicController, AdminHiringController, MePasswordController],
  providers: [
    { provide: HIRING_REPOSITORY, useClass: DrizzleHiringRepository },
    { provide: PRIVATE_FILE_STORAGE, inject: [ENV], useFactory: createFileStorage },
    { provide: CAPTCHA_VERIFIER, inject: [ENV], useFactory: createCaptchaVerifier },
    {
      provide: FIREBASE_ACCOUNT_ADMIN,
      inject: [ENV, FirebaseAdminService],
      useFactory: createFirebaseAccountAdmin,
    },
    HiringViewService,
    HiringWorkflowService,
    HiringApplicantService,
    HiringAdminService,
    HiringAccountService,
    PasswordChangedService,
    HiringTokenGuard,
    AdminAuditInterceptor,
  ],
})
export class HiringModule {}
