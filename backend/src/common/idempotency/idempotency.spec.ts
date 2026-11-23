import { Body, Controller, HttpException, type INestApplication, Post } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AllExceptionsFilter } from '../filters/all-exceptions.filter.js';
import { IDEMPOTENCY_STORE, IdempotencyInterceptor } from './idempotency.interceptor.js';
import {
  canonicalJson,
  hashRequest,
  IdempotencyStore,
  RedisKeyValueBackend,
  type KeyValueBackend,
  type RedisCommands,
} from './idempotency.store.js';
import { Idempotent } from './idempotent.decorator.js';

/** In-memory stand-in for Redis (SET EX NX / GET / DEL with TTL). */
class FakeRedis implements RedisCommands {
  readonly data = new Map<string, { value: string; expiresAt: number }>();
  now = 0;

  private live(key: string) {
    const entry = this.data.get(key);
    if (entry && entry.expiresAt <= this.now) {
      this.data.delete(key);
      return undefined;
    }
    return entry;
  }
  set(key: string, value: string, mode: 'EX', ttl: number, nx: 'NX'): Promise<'OK' | null>;
  set(key: string, value: string, mode: 'EX', ttl: number): Promise<'OK' | null>;
  set(key: string, value: string, _mode: 'EX', ttl: number, nx?: 'NX'): Promise<'OK' | null> {
    if (nx === 'NX' && this.live(key)) return Promise.resolve(null);
    this.data.set(key, { value, expiresAt: this.now + ttl * 1000 });
    return Promise.resolve('OK');
  }
  get(key: string): Promise<string | null> {
    return Promise.resolve(this.live(key)?.value ?? null);
  }
  del(key: string): Promise<number> {
    return Promise.resolve(this.data.delete(key) ? 1 : 0);
  }
  ttlSeconds(key: string): number | undefined {
    const e = this.data.get(key);
    return e && (e.expiresAt - this.now) / 1000;
  }
}

describe('canonicalJson / hashRequest', () => {
  it('is independent of key order', () => {
    expect(canonicalJson({ a: 1, b: { d: 1, c: [1, 2] } })).toBe(
      canonicalJson({ b: { c: [1, 2], d: 1 }, a: 1 }),
    );
  });

  it('differs when method, url or body differ', () => {
    const base = hashRequest('POST', '/pay', { amount: 100 });
    expect(hashRequest('POST', '/pay', { amount: 101 })).not.toBe(base);
    expect(hashRequest('PUT', '/pay', { amount: 100 })).not.toBe(base);
    expect(hashRequest('POST', '/pay2', { amount: 100 })).not.toBe(base);
    expect(hashRequest('post', '/pay', { amount: 100 })).toBe(base);
  });
});

describe('IdempotencyStore', () => {
  let redis: FakeRedis;
  let store: IdempotencyStore;

  beforeEach(() => {
    redis = new FakeRedis();
    store = new IdempotencyStore(new RedisKeyValueBackend(redis));
  });

  it('acquires a fresh key, then reports it in flight', async () => {
    expect(await store.begin('u1', 'k1', 'h1')).toEqual({ outcome: 'acquired' });
    expect(await store.begin('u1', 'k1', 'h1')).toEqual({ outcome: 'in_flight' });
  });

  it('flags a different payload hash as a mismatch, even while in flight', async () => {
    await store.begin('u1', 'k1', 'h1');
    expect(await store.begin('u1', 'k1', 'other')).toEqual({ outcome: 'mismatch' });
  });

  it('replays the stored status and body for 24 hours', async () => {
    await store.begin('u1', 'k1', 'h1');
    await store.complete('u1', 'k1', 'h1', { status: 201, body: { id: 7 } });
    expect(await store.begin('u1', 'k1', 'h1')).toEqual({
      outcome: 'replay',
      response: { status: 201, body: { id: 7 } },
    });
    expect(redis.ttlSeconds('idem:u1:k1')).toBe(24 * 60 * 60);

    redis.now += 24 * 60 * 60 * 1000 + 1;
    expect(await store.begin('u1', 'k1', 'h1')).toEqual({ outcome: 'acquired' });
  });

  it('expires a stuck in-flight claim', async () => {
    await store.begin('u1', 'k1', 'h1');
    redis.now += 61_000;
    expect(await store.begin('u1', 'k1', 'h1')).toEqual({ outcome: 'acquired' });
  });

  it('isolates keys by scope', async () => {
    await store.begin('u1', 'k1', 'h1');
    expect(await store.begin('u2', 'k1', 'h1')).toEqual({ outcome: 'acquired' });
  });

  it('release frees the key for a retry', async () => {
    await store.begin('u1', 'k1', 'h1');
    await store.release('u1', 'k1');
    expect(await store.begin('u1', 'k1', 'h1')).toEqual({ outcome: 'acquired' });
  });
});

describe('IdempotencyInterceptor', () => {
  let calls = 0;
  let gate: Promise<void> = Promise.resolve();

  @Controller('pay')
  class PayController {
    @Post()
    @Idempotent({ required: true })
    async create(@Body() body: { amount: number }) {
      calls++;
      await gate;
      if (body.amount < 0) throw new HttpException({ code: 'BAD_AMOUNT', message: 'bad' }, 422);
      return { id: calls, amount: body.amount };
    }

    @Post('optional')
    @Idempotent()
    optional(@Body() body: { amount: number }) {
      calls++;
      return { id: calls, amount: body.amount };
    }

    @Post('plain')
    plain() {
      calls++;
      return { id: calls };
    }
  }

  async function makeApp(store: IdempotencyStore | null): Promise<INestApplication> {
    const moduleRef = await Test.createTestingModule({
      controllers: [PayController],
      providers: [
        { provide: IDEMPOTENCY_STORE, useValue: store },
        { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
      ],
    }).compile();
    const app = moduleRef.createNestApplication({ logger: false });
    await app.init();
    return app;
  }

  let app: INestApplication;
  let redis: FakeRedis;

  beforeEach(async () => {
    calls = 0;
    gate = Promise.resolve();
    redis = new FakeRedis();
    app = await makeApp(new IdempotencyStore(new RedisKeyValueBackend(redis)));
  });
  afterEach(() => app.close());

  const post = (path: string, key: string | undefined, body: object) => {
    const r = request(app.getHttpServer()).post(path);
    if (key !== undefined) r.set('Idempotency-Key', key);
    return r.send(body);
  };

  it('rejects a missing key when required', async () => {
    const res = await post('/pay', undefined, { amount: 1 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    expect(calls).toBe(0);
  });

  it('rejects a malformed key', async () => {
    const res = await post('/pay', 'bad key!', { amount: 1 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_INVALID');
  });

  it('runs the handler once and replays status + body on retry', async () => {
    const first = await post('/pay', 'key-1', { amount: 5 });
    expect(first.status).toBe(201);
    expect(first.headers['idempotent-replayed']).toBeUndefined();

    const second = await post('/pay', 'key-1', { amount: 5 });
    expect(second.status).toBe(201);
    expect(second.body).toEqual(first.body);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(calls).toBe(1);
  });

  it('returns 409 when the same key is reused with a different payload', async () => {
    await post('/pay', 'key-1', { amount: 5 });
    const res = await post('/pay', 'key-1', { amount: 6 });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(calls).toBe(1);
  });

  it('returns 409 when the same key is still in flight', async () => {
    let release!: () => void;
    gate = new Promise<void>((resolve) => (release = resolve));
    const slow = post('/pay', 'key-2', { amount: 5 }).then((r) => r);
    await vi.waitFor(() => expect(calls).toBe(1));

    const concurrent = await post('/pay', 'key-2', { amount: 5 });
    expect(concurrent.status).toBe(409);
    expect(concurrent.body.error.code).toBe('IDEMPOTENCY_KEY_IN_FLIGHT');

    release();
    expect((await slow).status).toBe(201);
    expect(calls).toBe(1);
  });

  it('does not cache failures: the key is released so the client can retry', async () => {
    const failed = await post('/pay', 'key-3', { amount: -1 });
    expect(failed.status).toBe(422);
    const retried = await post('/pay', 'key-3', { amount: -1 });
    expect(retried.status).toBe(422);
    expect(calls).toBe(2);
  });

  it('treats the key as optional when not required, and ignores unmarked routes', async () => {
    expect((await post('/pay/optional', undefined, { amount: 1 })).status).toBe(201);
    expect((await post('/pay/optional', undefined, { amount: 1 })).status).toBe(201);
    expect(calls).toBe(2);

    await post('/pay/plain', 'key-4', {});
    await post('/pay/plain', 'key-4', {});
    expect(calls).toBe(4);
  });

  it('fails closed with 503 when the store is unavailable', async () => {
    const broken: KeyValueBackend = {
      setIfAbsent: () => Promise.reject(new Error('redis down')),
      get: () => Promise.reject(new Error('redis down')),
      set: () => Promise.reject(new Error('redis down')),
      del: () => Promise.reject(new Error('redis down')),
    };
    await app.close();
    app = await makeApp(new IdempotencyStore(broken));
    const res = await post('/pay', 'key-5', { amount: 1 });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('IDEMPOTENCY_UNAVAILABLE');
    expect(calls).toBe(0);
  });

  it('passes through when no store is configured (dev without Redis)', async () => {
    await app.close();
    app = await makeApp(null);
    expect((await post('/pay', 'key-6', { amount: 1 })).status).toBe(201);
    expect((await post('/pay', 'key-6', { amount: 1 })).status).toBe(201);
    expect(calls).toBe(2);
  });
});
