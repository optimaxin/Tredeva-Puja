import { HttpException, HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type { AuthUser, VerifiedToken } from '../auth/auth.types.js';
import { FirebaseAdminService } from '../auth/firebase-admin.service.js';
import { TokenVerificationError } from '../auth/token-verifier.js';
import { USERS_REPOSITORY, type UsersRepository } from './repositories/users.repository.js';

/** How recent the other account's OTP sign-in must be. */
export const MERGE_MAX_AUTH_AGE_SECONDS = 5 * 60;

const fail = (status: HttpStatus, code: string, message: string) =>
  new HttpException({ code, message }, status);

/**
 * Folds the signed-in account into the account that already owns a phone number.
 *
 * Shared login across Tredeva platforms means a person can end up with two Firebase users: one
 * from phone sign-in on another platform, one from Google here. The user proves they own the
 * phone by completing its SMS code (the client signs in to the owning account and sends us that
 * ID token). The OWNING account survives so the other platforms keep working; this platform's
 * profile row (bookings, addresses, ...) is re-pointed to it and the signed-in Firebase user's
 * sign-in methods are moved over.
 */
@Injectable()
export class AccountMergeService {
  private readonly logger = new Logger(AccountMergeService.name);

  constructor(
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    private readonly firebase: FirebaseAdminService,
  ) {}

  /** Returns a custom token the client signs in with, as the surviving account. */
  async mergeIntoPhoneOwner(
    current: AuthUser,
    currentToken: VerifiedToken,
    ownerIdToken: string,
    now: () => number = () => Math.floor(Date.now() / 1000),
  ): Promise<{ customToken: string }> {
    if (!this.firebase.adminAuth()) {
      throw fail(HttpStatus.SERVICE_UNAVAILABLE, 'AUTH_NOT_CONFIGURED', 'Account merge is unavailable.');
    }
    let owner: VerifiedToken;
    try {
      owner = await this.firebase.verify(ownerIdToken);
    } catch (err) {
      if (err instanceof TokenVerificationError) {
        throw fail(HttpStatus.UNAUTHORIZED, 'MERGE_TOKEN_INVALID', 'Verify your phone number again.');
      }
      throw err;
    }
    if (
      !owner.phoneVerified ||
      owner.signInProvider !== 'phone' ||
      owner.authTime === undefined ||
      now() - owner.authTime > MERGE_MAX_AUTH_AGE_SECONDS
    ) {
      throw fail(HttpStatus.UNAUTHORIZED, 'MERGE_TOKEN_INVALID', 'Verify your phone number again.');
    }
    if (owner.uid === currentToken.uid) {
      throw fail(HttpStatus.BAD_REQUEST, 'MERGE_SAME_ACCOUNT', 'This number is already on your account.');
    }
    // Both accounts already have a profile on this platform: merging bookings etc. needs a human.
    if (await this.users.findByFirebaseUid(owner.uid)) {
      throw fail(
        HttpStatus.CONFLICT,
        'ACCOUNT_MERGE_CONFLICT',
        'This number belongs to another account that already has a profile here. Sign in with that account.',
      );
    }

    // DB first, Firebase second; undo the DB change if Firebase fails.
    const rekeyed = await this.users.rekeyFirebaseUid(current.id, owner.uid);
    if (!rekeyed) throw fail(HttpStatus.NOT_FOUND, 'USER_NOT_FOUND', 'No profile for this account.');
    try {
      const customToken = await this.firebase.absorbUser(owner.uid, currentToken.uid);
      return { customToken };
    } catch (err) {
      this.logger.error({ err }, 'Account merge failed in Firebase; reverting profile re-key');
      await this.users.rekeyFirebaseUid(current.id, currentToken.uid);
      throw fail(HttpStatus.BAD_GATEWAY, 'ACCOUNT_MERGE_FAILED', 'Could not merge the accounts. Try again.');
    }
  }
}
