/** `asha@example.com` -> `a***@example.com`. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return '***';
  return `${email.slice(0, 1)}***${email.slice(at)}`;
}

/** `+919876543210` -> `+91*****3210` (keeps a +CC prefix and the last 4 digits). */
export function maskPhone(phone: string): string {
  const p = phone.trim();
  if (p.length <= 6) return '*'.repeat(p.length);
  const head = p.startsWith('+') ? p.slice(0, 3) : '';
  return `${head}${'*'.repeat(p.length - head.length - 4)}${p.slice(-4)}`;
}

export const REDACTED = '[REDACTED]';

const SENSITIVE_KEY =
  /(^|_|-)(email|phone|mobile|line1|line2|landmark|address|dob|dateofbirth|aadhaar|password|secret|token|authorization|name|displayname|gotra|nakshatra)|enc$|hash$/i;
const EMAIL_VALUE = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const PHONE_VALUE = /^\+?[0-9][0-9\s-]{8,16}[0-9]$/;

/**
 * Deep-clones `value` for the audit log, replacing anything that looks like PII: by key name
 * (email, phone, address lines, names, tokens, ciphertext, hashes ...) and by value shape
 * (email addresses, phone numbers). Role lists, ids and counters survive.
 */
export function redactPii(value: unknown, depth = 0): unknown {
  if (depth > 8) return REDACTED;
  if (typeof value === 'string') {
    return EMAIL_VALUE.test(value) || PHONE_VALUE.test(value.trim()) ? REDACTED : value;
  }
  if (Array.isArray(value)) return value.map((v) => redactPii(v, depth + 1));
  if (value instanceof Date) return value.toISOString();
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, v]) => [
        key,
        SENSITIVE_KEY.test(key) ? REDACTED : redactPii(v, depth + 1),
      ]),
    );
  }
  return value;
}
