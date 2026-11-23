import { createHmac } from 'node:crypto';

export type BlindIndexKind = 'email' | 'phone' | 'pan';

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Keeps a leading + and digits only, so `+91 98765-43210` and `+919876543210` match. */
export function normalizePhone(phone: string): string {
  const trimmed = phone.trim();
  const digits = trimmed.replace(/\D/g, '');
  return trimmed.startsWith('+') ? `+${digits}` : digits;
}

/**
 * Deterministic HMAC-SHA256 (hex) used to look rows up by email/phone without storing the
 * plaintext. The kind is mixed in so the same string can never collide across indexes.
 */
export function blindIndex(pepper: string, kind: BlindIndexKind, value: string): string {
  const normalized =
    kind === 'email'
      ? normalizeEmail(value)
      : kind === 'pan'
        ? value.trim().toUpperCase()
        : normalizePhone(value);
  return createHmac('sha256', pepper).update(`${kind}:${normalized}`).digest('hex');
}
