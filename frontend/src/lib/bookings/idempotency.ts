/**
 * Idempotency keys for the two calls that need one (`POST /bookings`, `POST /bookings/:id/pay`).
 *
 * A key identifies one *attempt*: the same key is sent on every retry of the same request body
 * (double click, flaky network, closing and reopening the payment popup), so the server answers
 * with the same booking and the same order instead of creating another. Change the body (the
 * customer edits the slot, say) and the next call gets a fresh key, because a key with a
 * different body would be rejected as a misuse. `rotate` forces a new key (a deliberate new
 * attempt, e.g. after QUOTE_EXPIRED).
 */

export const newIdempotencyKey = (): string =>
  globalThis.crypto?.randomUUID?.() ??
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random()
    .toString(36)
    .slice(2)}`;

/** JSON with sorted keys so equal bodies always compare equal. */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export interface IdempotencyKeys {
  /** The key for `scope` and this exact body; stable until the body changes or `rotate` is called. */
  keyFor: (scope: string, body: unknown) => string;
  /** Forget a scope so its next call is a new attempt. */
  rotate: (scope: string) => void;
  /** Forget everything (a brand new booking attempt). */
  reset: () => void;
}

export function createIdempotencyKeys(
  generate: () => string = newIdempotencyKey,
): IdempotencyKeys {
  const keys = new Map<string, { fingerprint: string; key: string }>();
  return {
    keyFor(scope, body) {
      const fingerprint = stableStringify(body);
      const held = keys.get(scope);
      if (held && held.fingerprint === fingerprint) return held.key;
      const key = generate();
      keys.set(scope, { fingerprint, key });
      return key;
    },
    rotate: (scope) => void keys.delete(scope),
    reset: () => keys.clear(),
  };
}
