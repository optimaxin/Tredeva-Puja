import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types.js';
import type { MeResponse } from '../users/dto/schemas.js';
import { USERS_REPOSITORY, type UsersRepository } from '../users/repositories/users.repository.js';
import { UsersService } from '../users/users.service.js';
import {
  FIREBASE_ACCOUNT_ADMIN,
  type FirebaseAccountAdmin,
} from './firebase/firebase-account-admin.js';

/**
 * Clears `must_change_password` after the pandit replaced the temporary password in Firebase.
 *
 * Verification (what is and is not proven):
 *  - With the Admin SDK (service account / emulator): Firebase moves `tokensValidAfterTime` when a
 *    password is changed. The API compares it with the value recorded when the temporary password
 *    was issued (`users.password_baseline_at`) and answers 409 PASSWORD_NOT_CHANGED unless it moved.
 *    If no baseline was recorded (unknown), the call is trusted, like the dev fallback.
 *  - Dev REST fallback (no service account): the API cannot read Firebase, so the call is trusted.
 *    It is only reachable with APP_ENV=dev.
 * Trusting the call only ever hurts the caller: the flag guards the pandit's own account, whose
 * temporary password the admin already knows.
 */
@Injectable()
export class PasswordChangedService {
  constructor(
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    @Inject(FIREBASE_ACCOUNT_ADMIN) private readonly firebase: FirebaseAccountAdmin,
    private readonly usersService: UsersService,
  ) {}

  async confirm(actor: AuthUser): Promise<MeResponse> {
    const user = await this.users.findById(actor.id);
    if (!user) return this.usersService.getMe(actor.id);
    if (user.mustChangePassword) {
      if (this.firebase.canVerifyPasswordChange && user.passwordBaselineAt) {
        const validAfter = await this.firebase.getTokensValidAfter(user.firebaseUid);
        if (!validAfter || validAfter.getTime() <= user.passwordBaselineAt.getTime()) {
          throw new HttpException(
            {
              code: 'PASSWORD_NOT_CHANGED',
              message: 'The temporary password has not been changed yet. Change it and try again.',
            },
            HttpStatus.CONFLICT,
          );
        }
      }
      await this.users.clearMustChangePassword(user.id);
    }
    return this.usersService.getMe(actor.id);
  }
}
