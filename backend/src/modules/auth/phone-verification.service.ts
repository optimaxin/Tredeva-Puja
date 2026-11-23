import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import { USERS_REPOSITORY, type UsersRepository } from '../users/repositories/users.repository.js';

/** The one error every "verified phone required" check answers with. */
export const phoneNotVerified = () =>
  new HttpException(
    { code: 'PHONE_NOT_VERIFIED', message: 'Verify your phone number to book a puja' },
    HttpStatus.FORBIDDEN,
  );

/**
 * Service-level check for "this user has an OTP-verified phone" (`users.phone_verified_at`).
 * Booking services call `assertVerified(userId)` as defence in depth next to the route-level
 * `@RequirePhoneVerified()`. Reads the database every time, so it is never stale.
 */
@Injectable()
export class PhoneVerificationService {
  constructor(@Inject(USERS_REPOSITORY) private readonly users: UsersRepository) {}

  async isVerified(userId: string): Promise<boolean> {
    const user = await this.users.findById(userId);
    return user?.phoneVerifiedAt != null;
  }

  /** Throws 403 PHONE_NOT_VERIFIED when the user is unknown or has no verified phone. */
  async assertVerified(userId: string): Promise<void> {
    if (!(await this.isVerified(userId))) throw phoneNotVerified();
  }
}
