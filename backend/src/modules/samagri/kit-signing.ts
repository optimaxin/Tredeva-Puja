import {
  createPrivateKey,
  createPublicKey,
  randomBytes,
  sign as edSign,
  timingSafeEqual,
  verify as edVerify,
  type KeyObject,
} from 'node:crypto';

/**
 * Ed25519 kit QR (docs/PHASE9_CONTRACT.md, 9e). Payload `TK1.<code>.<sig>`; `sig` = base64url Ed25519 signature over the
 * UTF-8 string `tredeva-kit:v1:<code>:<kitId>`. Verification works with the public key alone (the Tredeva Store may sign
 * and this backend only verifies); signing needs the private key.
 */
export const KIT_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // [A-HJ-NP-Z2-9], 32 symbols
export const KIT_CODE_LENGTH = 12;
export const KIT_CODE_RE = /^[A-HJ-NP-Z2-9]{12}$/;
/** An Ed25519 signature is 64 bytes = 86 base64url characters (no padding). */
const SIG_RE = /^[A-Za-z0-9_-]{86}$/;
export const KIT_PAYLOAD_PREFIX = 'TK1';

export type KitVerdict = 'VALID' | 'INVALID' | 'VOID' | 'UNKNOWN';

export const kitMessage = (code: string, kitId: string): Buffer =>
  Buffer.from(`tredeva-kit:v1:${code}:${kitId}`, 'utf8');

/** 12 random characters from the unambiguous alphabet (32 symbols, so a masked byte is unbiased). */
export function generateKitCode(): string {
  const bytes = randomBytes(KIT_CODE_LENGTH);
  let out = '';
  for (const b of bytes) out += KIT_CODE_ALPHABET[b & 31];
  return out;
}

export const buildKitPayload = (code: string, signature: string): string =>
  `${KIT_PAYLOAD_PREFIX}.${code}.${signature}`;

/** Null for anything that is not exactly `TK1.<12 chars>.<86 chars>` (the caller never says which part failed). */
export function parseKitPayload(payload: string): { code: string; signature: string } | null {
  if (typeof payload !== 'string' || payload.length > 200) return null;
  const parts = payload.split('.');
  if (parts.length !== 3 || parts[0] !== KIT_PAYLOAD_PREFIX) return null;
  const [, code, signature] = parts as [string, string, string];
  if (!KIT_CODE_RE.test(code) || !SIG_RE.test(signature)) return null;
  return { code, signature };
}

const pemOf = (b64: string): string => Buffer.from(b64, 'base64').toString('utf8');

export class KitSigner {
  private readonly privateKey: KeyObject | null;
  private readonly publicKey: KeyObject | null;

  /** Both inputs are base64-wrapped PEM (PKCS8 private, SPKI public), as the env vars carry them. */
  constructor(keys: { privateKeyB64?: string | undefined; publicKeyB64?: string | undefined }) {
    this.privateKey = keys.privateKeyB64
      ? createPrivateKey({ key: pemOf(keys.privateKeyB64), format: 'pem' })
      : null;
    this.publicKey = keys.publicKeyB64
      ? createPublicKey({ key: pemOf(keys.publicKeyB64), format: 'pem' })
      : this.privateKey
        ? createPublicKey(this.privateKey)
        : null;
    for (const k of [this.privateKey, this.publicKey]) {
      if (k && k.asymmetricKeyType !== 'ed25519')
        throw new Error('kit signing keys must be Ed25519');
    }
  }

  get canSign(): boolean {
    return this.privateKey !== null;
  }
  get canVerify(): boolean {
    return this.publicKey !== null;
  }

  /** Throws when no private key is configured: the service maps that to 503 KIT_SIGNING_NOT_CONFIGURED first. */
  sign(code: string, kitId: string): string {
    if (!this.privateKey) throw new Error('KIT_SIGNING_NOT_CONFIGURED');
    return edSign(null, kitMessage(code, kitId), this.privateKey).toString('base64url');
  }

  /** True only for a well-formed signature that verifies for exactly this (code, kitId). Never throws. */
  verify(code: string, kitId: string, signature: string): boolean {
    if (!this.publicKey || !KIT_CODE_RE.test(code) || !SIG_RE.test(signature)) return false;
    try {
      const raw = Buffer.from(signature, 'base64url');
      // The last base64url character of 64 bytes carries 2 padding bits that Node ignores, so several strings decode
      // to the same bytes. Only the canonical spelling (the one we print) is accepted.
      if (raw.toString('base64url') !== signature) return false;
      return edVerify(null, kitMessage(code, kitId), this.publicKey, raw);
    } catch {
      return false;
    }
  }
}

/** Constant-time equality of two strings (the signature stored vs presented). */
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}
