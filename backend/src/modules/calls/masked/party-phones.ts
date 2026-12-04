import { Inject, Injectable, Logger } from '@nestjs/common';
import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../../../common/crypto/pii-crypto.js';
import { USERS_REPOSITORY, type UsersRepository } from '../../users/repositories/users.repository.js';

export const CALL_PARTY_PHONES = Symbol('CALL_PARTY_PHONES');

/** Resolves a user's phone number for a masked call. The number is returned to the caller in memory only. */
export interface CallPartyPhones {
  phoneOf(userId: string): Promise<string | null>;
}

@Injectable()
export class UserCallPartyPhones implements CallPartyPhones {
  private readonly logger = new Logger('MaskedCallPhones');

  constructor(
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    @Inject(PII_CRYPTO) private readonly crypto: PiiCrypto,
  ) {}

  async phoneOf(userId: string): Promise<string | null> {
    const user = await this.users.findById(userId);
    if (!user?.phoneEnc) return null;
    try {
      return this.crypto.decrypt(PII_FIELDS.userPhone, user.phoneEnc);
    } catch {
      this.logger.warn(`user ${userId}: stored phone could not be decrypted`);
      return null;
    }
  }
}
