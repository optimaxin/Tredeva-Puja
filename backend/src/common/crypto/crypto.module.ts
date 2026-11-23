import { Global, Logger, Module } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import { keyRingFromBase64 } from './aes-gcm.js';
import { PII_CRYPTO, PiiCrypto } from './pii-crypto.js';

/**
 * Staging/prod always have both values (env validation). In dev they may be missing, in which
 * case an ephemeral value is generated for this process only and a loud warning is logged:
 * anything encrypted with it cannot be read after a restart.
 */
export function createPiiCrypto(env: Env, logger = new Logger('PiiCrypto')): PiiCrypto {
  let key = env.PII_ENCRYPTION_KEY;
  let pepper = env.PII_HASH_PEPPER;
  if (!key) {
    if (env.APP_ENV !== 'dev') throw new Error('PII_ENCRYPTION_KEY is required');
    key = randomBytes(32).toString('base64');
    logger.warn(
      '!!! PII_ENCRYPTION_KEY is not set: generated an EPHEMERAL key for this process. ' +
        'Encrypted PII will be UNREADABLE after a restart. Set PII_ENCRYPTION_KEY in .env.',
    );
  }
  if (!pepper) {
    if (env.APP_ENV !== 'dev') throw new Error('PII_HASH_PEPPER is required');
    pepper = randomBytes(32).toString('base64');
    logger.warn(
      '!!! PII_HASH_PEPPER is not set: generated an EPHEMERAL pepper for this process. ' +
        'Phone/email lookups will not match data hashed before this restart.',
    );
  }
  return new PiiCrypto(keyRingFromBase64(key), pepper);
}

@Global()
@Module({
  providers: [
    { provide: PII_CRYPTO, inject: [ENV], useFactory: (env: Env) => createPiiCrypto(env) },
  ],
  exports: [PII_CRYPTO],
})
export class CryptoModule {}
