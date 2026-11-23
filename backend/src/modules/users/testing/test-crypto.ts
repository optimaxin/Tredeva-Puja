import { randomBytes } from 'node:crypto';
import { keyRingFromBase64 } from '../../../common/crypto/aes-gcm.js';
import { PiiCrypto } from '../../../common/crypto/pii-crypto.js';

export const createTestCrypto = () =>
  new PiiCrypto(keyRingFromBase64(randomBytes(32).toString('base64')), 'test-pepper-'.repeat(4));
