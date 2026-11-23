import { createHash } from 'node:crypto';
import { CryptoError } from './aes-gcm.js';

/**
 * Aadhaar numbers are never stored. When Phase 3 needs to detect duplicates it stores only
 * `sha256(pepper + number)` (hex), produced here. Whitespace and hyphens are ignored.
 */
export function aadhaarHash(pepper: string, aadhaarNumber: string): string {
  const digits = aadhaarNumber.replace(/[\s-]/g, '');
  if (!/^[0-9]{12}$/.test(digits)) {
    throw new CryptoError('Aadhaar number must be 12 digits');
  }
  return createHash('sha256').update(`${pepper}${digits}`, 'utf8').digest('hex');
}
