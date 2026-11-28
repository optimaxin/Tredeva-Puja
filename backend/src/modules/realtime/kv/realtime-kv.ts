import type { Redis } from 'ioredis';

/** Injection token for the small key-value surface realtime features need (Redis in prod, memory in dev/tests). */
export const REALTIME_KV = Symbol('REALTIME_KV');

/** Everything is TTL'd in milliseconds. Implementations throw when the backend is down; callers decide fail-open/closed. */
export interface RealtimeKv {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlMs?: number): Promise<void>;
  /** `SET key value PX ttl NX`: true when this call created the key. */
  setIfAbsent(key: string, value: string, ttlMs: number): Promise<boolean>;
  del(...keys: string[]): Promise<void>;
  /** Fixed-window counter: increments and returns the count; the window starts at the first hit. */
  incrWindow(key: string, windowMs: number): Promise<number>;
  /** Replaces the hash with `fields` and (re)sets its TTL. */
  hset(key: string, fields: Record<string, string>, ttlMs: number): Promise<void>;
  hgetall(key: string): Promise<Record<string, string> | null>;
  geoAdd(key: string, lng: number, lat: number, member: string): Promise<void>;
  geoRemove(key: string, member: string): Promise<void>;
  sadd(key: string, member: string): Promise<void>;
  srem(key: string, member: string): Promise<void>;
  smembers(key: string): Promise<string[]>;
}

const INCR_WINDOW_LUA = `
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return n`;

export class RedisKv implements RealtimeKv {
  constructor(private readonly redis: Redis) {}

  get(key: string): Promise<string | null> {
    return this.redis.get(key);
  }

  async set(key: string, value: string, ttlMs?: number): Promise<void> {
    if (ttlMs) await this.redis.set(key, value, 'PX', ttlMs);
    else await this.redis.set(key, value);
  }

  async setIfAbsent(key: string, value: string, ttlMs: number): Promise<boolean> {
    return (await this.redis.set(key, value, 'PX', ttlMs, 'NX')) === 'OK';
  }

  async del(...keys: string[]): Promise<void> {
    if (keys.length > 0) await this.redis.del(...keys);
  }

  async incrWindow(key: string, windowMs: number): Promise<number> {
    return Number(await this.redis.eval(INCR_WINDOW_LUA, 1, key, String(windowMs)));
  }

  async hset(key: string, fields: Record<string, string>, ttlMs: number): Promise<void> {
    await this.redis.multi().del(key).hset(key, fields).pexpire(key, ttlMs).exec();
  }

  async hgetall(key: string): Promise<Record<string, string> | null> {
    const all = await this.redis.hgetall(key);
    return Object.keys(all).length > 0 ? all : null;
  }

  async geoAdd(key: string, lng: number, lat: number, member: string): Promise<void> {
    await this.redis.geoadd(key, lng, lat, member);
  }

  async geoRemove(key: string, member: string): Promise<void> {
    await this.redis.zrem(key, member);
  }

  async sadd(key: string, member: string): Promise<void> {
    await this.redis.sadd(key, member);
  }

  async srem(key: string, member: string): Promise<void> {
    await this.redis.srem(key, member);
  }

  smembers(key: string): Promise<string[]> {
    return this.redis.smembers(key);
  }
}

interface Entry {
  value: unknown;
  expiresAt: number | null;
}

/** In-process store with real TTL semantics against an injectable clock. Dev without Redis and tests. */
export class MemoryKv implements RealtimeKv {
  private readonly data = new Map<string, Entry>();
  /** Test hook: every operation rejects while set. */
  failWith: Error | null = null;
  /** Geo members by key (`lng,lat`), for assertions. */
  readonly geo = new Map<string, Map<string, [number, number]>>();

  constructor(private readonly now: () => number = Date.now) {}

  private live<T>(key: string): T | undefined {
    if (this.failWith) throw this.failWith;
    const e = this.data.get(key);
    if (!e) return undefined;
    if (e.expiresAt !== null && e.expiresAt <= this.now()) {
      this.data.delete(key);
      return undefined;
    }
    return e.value as T;
  }

  private put(key: string, value: unknown, ttlMs?: number): void {
    this.data.set(key, { value, expiresAt: ttlMs ? this.now() + ttlMs : null });
  }

  get(key: string): Promise<string | null> {
    return Promise.resolve(this.live<string>(key) ?? null);
  }

  set(key: string, value: string, ttlMs?: number): Promise<void> {
    this.live(key);
    this.put(key, value, ttlMs);
    return Promise.resolve();
  }

  setIfAbsent(key: string, value: string, ttlMs: number): Promise<boolean> {
    if (this.live(key) !== undefined) return Promise.resolve(false);
    this.put(key, value, ttlMs);
    return Promise.resolve(true);
  }

  del(...keys: string[]): Promise<void> {
    this.live('');
    for (const k of keys) this.data.delete(k);
    return Promise.resolve();
  }

  incrWindow(key: string, windowMs: number): Promise<number> {
    const current = this.live<number>(key);
    if (current === undefined) {
      this.put(key, 1, windowMs);
      return Promise.resolve(1);
    }
    const entry = this.data.get(key)!;
    entry.value = current + 1;
    return Promise.resolve(current + 1);
  }

  hset(key: string, fields: Record<string, string>, ttlMs: number): Promise<void> {
    this.live(key);
    this.put(key, { ...fields }, ttlMs);
    return Promise.resolve();
  }

  hgetall(key: string): Promise<Record<string, string> | null> {
    const v = this.live<Record<string, string>>(key);
    return Promise.resolve(v ? { ...v } : null);
  }

  geoAdd(key: string, lng: number, lat: number, member: string): Promise<void> {
    this.live('');
    const set = this.geo.get(key) ?? new Map<string, [number, number]>();
    set.set(member, [lng, lat]);
    this.geo.set(key, set);
    return Promise.resolve();
  }

  geoRemove(key: string, member: string): Promise<void> {
    this.live('');
    this.geo.get(key)?.delete(member);
    return Promise.resolve();
  }

  sadd(key: string, member: string): Promise<void> {
    const set = this.live<Set<string>>(key) ?? new Set<string>();
    set.add(member);
    this.put(key, set);
    return Promise.resolve();
  }

  srem(key: string, member: string): Promise<void> {
    this.live<Set<string>>(key)?.delete(member);
    return Promise.resolve();
  }

  smembers(key: string): Promise<string[]> {
    return Promise.resolve([...(this.live<Set<string>>(key) ?? [])]);
  }

  /** Test helper: remaining TTL of a key in ms (null = none / no expiry / missing). */
  ttlMs(key: string): number | null {
    const e = this.data.get(key);
    return e && e.expiresAt !== null ? e.expiresAt - this.now() : null;
  }
}
