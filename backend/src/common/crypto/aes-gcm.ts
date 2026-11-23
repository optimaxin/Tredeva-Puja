import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

export class CryptoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CryptoError';
  }
}

export interface KeyRing {
  /** Version used for new ciphertexts, e.g. `v1`. */
  currentVersion: string;
  /** Every key still allowed to decrypt, by version. Keep old versions until data is re-encrypted. */
  keys: Readonly<Record<string, Buffer>>;
}

const VERSION = /^v[0-9]+$/;

/** Parses a base64 32-byte key (the PII_ENCRYPTION_KEY format). */
export function parseKey(base64: string): Buffer {
  const key = Buffer.from(base64, 'base64');
  if (key.length !== KEY_BYTES) {
    throw new CryptoError(`Encryption key must be ${KEY_BYTES} bytes (base64 encoded)`);
  }
  return key;
}

export function keyRingFromBase64(base64: string, version = 'v1'): KeyRing {
  return { currentVersion: version, keys: { [version]: parseKey(base64) } };
}

function assertRing(ring: KeyRing): void {
  const current = ring.keys[ring.currentVersion];
  if (!VERSION.test(ring.currentVersion) || !current) {
    throw new CryptoError('Key ring has no key for its current version');
  }
  for (const [version, key] of Object.entries(ring.keys)) {
    if (!VERSION.test(version) || key.length !== KEY_BYTES) {
      throw new CryptoError(`Invalid key ring entry ${version}`);
    }
  }
}

/**
 * AES-256-GCM with a fresh random 96-bit IV per message. Output is the versioned envelope
 * `v1:<iv>:<tag>:<ciphertext>` (each part standard base64, so `:` is an unambiguous separator).
 * The version selects the key on decrypt, so keys can rotate without a flag day.
 *
 * `aad` (optional) is authenticated but not stored. Pass a stable label such as
 * `users.email` so a ciphertext copied into a different column fails to decrypt.
 */
export function encrypt(ring: KeyRing, plaintext: string, aad?: string): string {
  assertRing(ring);
  const key = ring.keys[ring.currentVersion] as Buffer;
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
  if (aad !== undefined) cipher.setAAD(Buffer.from(aad, 'utf8'));
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    ring.currentVersion,
    iv.toString('base64'),
    tag.toString('base64'),
    body.toString('base64'),
  ].join(':');
}

export function decrypt(ring: KeyRing, envelope: string, aad?: string): string {
  const parts = envelope.split(':');
  const [version, ivB64, tagB64, bodyB64] = parts;
  if (
    parts.length !== 4 ||
    version === undefined ||
    ivB64 === undefined ||
    tagB64 === undefined ||
    bodyB64 === undefined
  ) {
    throw new CryptoError('Malformed ciphertext envelope');
  }
  const key = ring.keys[version];
  if (!key) throw new CryptoError(`No key for ciphertext version ${version}`);
  const iv = Buffer.from(ivB64, 'base64');
  const tag = Buffer.from(tagB64, 'base64');
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
    throw new CryptoError('Malformed ciphertext envelope');
  }
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
    if (aad !== undefined) decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(tag);
    return Buffer.concat([
      decipher.update(Buffer.from(bodyB64, 'base64')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    // Deliberately vague: do not reveal whether the key, tag, aad or body was wrong.
    throw new CryptoError('Decryption failed (wrong key or tampered data)');
  }
}

/** Version prefix of an envelope (`v1`), or null if it is not one. Useful for re-encryption jobs. */
export function envelopeVersion(envelope: string): string | null {
  const version = envelope.split(':', 1)[0];
  return version !== undefined && VERSION.test(version) ? version : null;
}
