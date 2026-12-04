import { fallbackUuid } from "@tredeva/shared";

/**
 * One Idempotency-Key per user intent (docs/PHASE5_CONTRACT.md): the same key is sent on every retry of the same
 * body (double tap, flaky network, reopening checkout) so the server answers with the same booking/order. A changed
 * body gets a fresh key; `rotate` forces a new attempt (e.g. after QUOTE_EXPIRED).
 */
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
  keyFor: (scope: string, body: unknown) => string;
  rotate: (scope: string) => void;
  reset: () => void;
}

export function createIdempotencyKeys(generate: () => string = fallbackUuid): IdempotencyKeys {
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
