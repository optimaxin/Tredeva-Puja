import { Inject, Injectable, Logger } from '@nestjs/common';
import { FirebaseAdminService } from '../auth/firebase-admin.service.js';

export const IDENTITY_REVOKER = Symbol('IDENTITY_REVOKER');

/** Deletes the sign-in identity so the person can no longer authenticate (and the uid cannot re-create a row). */
export interface IdentityRevoker {
  /** True when the identity is gone (or was already gone); false when it could not be deleted (logged, never thrown). */
  revoke(firebaseUid: string): Promise<boolean>;
}

@Injectable()
export class FirebaseIdentityRevoker implements IdentityRevoker {
  private readonly logger = new Logger('AccountDeletion');

  constructor(@Inject(FirebaseAdminService) private readonly firebase: FirebaseAdminService) {}

  async revoke(firebaseUid: string): Promise<boolean> {
    const auth = this.firebase.adminAuth();
    if (!auth) {
      this.logger.warn('Firebase Admin credentials missing: identity not deleted');
      return false;
    }
    try {
      await auth.deleteUser(firebaseUid);
      return true;
    } catch (err) {
      if ((err as { code?: string }).code === 'auth/user-not-found') return true;
      this.logger.error(`Firebase deleteUser failed: ${(err as { code?: string }).code ?? 'unknown'}`);
      return false;
    }
  }
}

/** Tests: records the uids it was asked to delete. */
export class RecordingIdentityRevoker implements IdentityRevoker {
  readonly revoked: string[] = [];
  fail = false;
  revoke(firebaseUid: string): Promise<boolean> {
    if (this.fail) return Promise.resolve(false);
    this.revoked.push(firebaseUid);
    return Promise.resolve(true);
  }
}
