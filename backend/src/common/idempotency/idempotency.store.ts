import { createHash } from 'node:crypto';

export const IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60;
/** How long a claimed-but-unfinished key blocks retries (protects against a crashed request). */
export const IDEMPOTENCY_IN_FLIGHT_TTL_SECONDS = 60;

/** Minimal key/value surface the store needs; Redis implements it, tests use an in-memory fake. */
export interface KeyValueBackend {
  /** SET key value EX ttl NX. Resolves true if the key was created. */
  setIfAbsent(key: string, value: string, ttlSeconds: number): Promise<boolean>;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  del(key: string): Promise<void>;
}

/** The subset of ioredis used by the Redis backend (keeps tests free of a real client). */
export interface RedisCommands {
  set(key: string, value: string, mode: 'EX', ttl: number, nx: 'NX'): Promise<'OK' | null>;
  set(key: string, value: string, mode: 'EX', ttl: number): Promise<'OK' | null>;
  get(key: string): Promise<string | null>;
  del(key: string): Promise<number>;
}

export class RedisKeyValueBackend implements KeyValueBackend {
  constructor(private readonly redis: RedisCommands) {}

  async setIfAbsent(key: string, value: string, ttlSeconds: number): Promise<boolean> {
    return (await this.redis.set(key, value, 'EX', ttlSeconds, 'NX')) === 'OK';
  }
  get(key: string): Promise<string | null> {
    return this.redis.get(key);
  }
  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    await this.redis.set(key, value, 'EX', ttlSeconds);
  }
  async del(key: string): Promise<void> {
    await this.redis.del(key);
  }
}

export interface StoredResponse {
  status: number;
  body: unknown;
}

type StoredRecord =
  | { state: 'in_flight'; hash: string }
  | { state: 'completed'; hash: string; status: number; body: unknown };

export type BeginResult =
  | { outcome: 'acquired' }
  | { outcome: 'in_flight' }
  | { outcome: 'mismatch' }
  | { outcome: 'replay'; response: StoredResponse };

/** JSON with sorted object keys so semantically equal payloads hash identically. */
export function canonicalJson(value: unknown): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`);
  return `{${entries.join(',')}}`;
}

export function hashRequest(method: string, url: string, body: unknown): string {
  return createHash('sha256')
    .update(`${method.toUpperCase()}\n${url}\n${canonicalJson(body)}`)
    .digest('hex');
}

export class IdempotencyStore {
  constructor(
    private readonly backend: KeyValueBackend,
    private readonly ttlSeconds = IDEMPOTENCY_TTL_SECONDS,
    private readonly inFlightTtlSeconds = IDEMPOTENCY_IN_FLIGHT_TTL_SECONDS,
  ) {}

  private redisKey(scope: string, key: string): string {
    return `idem:${scope}:${key}`;
  }

  /** Claims the key, or reports why it cannot be claimed. */
  async begin(scope: string, key: string, hash: string): Promise<BeginResult> {
    const redisKey = this.redisKey(scope, key);
    const claim: StoredRecord = { state: 'in_flight', hash };
    // Two attempts: the existing record can expire between SET NX and GET.
    for (let attempt = 0; attempt < 2; attempt++) {
      if (
        await this.backend.setIfAbsent(redisKey, JSON.stringify(claim), this.inFlightTtlSeconds)
      ) {
        return { outcome: 'acquired' };
      }
      const raw = await this.backend.get(redisKey);
      if (raw === null) continue;
      const existing = JSON.parse(raw) as StoredRecord;
      if (existing.hash !== hash) return { outcome: 'mismatch' };
      if (existing.state === 'in_flight') return { outcome: 'in_flight' };
      return { outcome: 'replay', response: { status: existing.status, body: existing.body } };
    }
    return { outcome: 'in_flight' };
  }

  async complete(
    scope: string,
    key: string,
    hash: string,
    response: StoredResponse,
  ): Promise<void> {
    const record: StoredRecord = {
      state: 'completed',
      hash,
      status: response.status,
      body: response.body ?? null,
    };
    await this.backend.set(this.redisKey(scope, key), JSON.stringify(record), this.ttlSeconds);
  }

  /** Frees the key so the client can retry (used when the handler failed). */
  async release(scope: string, key: string): Promise<void> {
    await this.backend.del(this.redisKey(scope, key));
  }
}
