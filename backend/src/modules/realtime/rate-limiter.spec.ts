import { MemoryKv } from './kv/realtime-kv.js';
import { RateLimiter } from './rate-limiter.js';

const RULE = { max: 3, windowMs: 1000 };

function setup() {
  const t = { now: 1_000_000 };
  const kv = new MemoryKv(() => t.now);
  return { t, kv, limiter: new RateLimiter(kv) };
}

describe('RateLimiter', () => {
  it('allows up to max hits in a window, then refuses', async () => {
    const { limiter } = setup();
    const results = [];
    for (let i = 0; i < 5; i++) results.push(await limiter.allow('u1', RULE));
    expect(results).toEqual([true, true, true, false, false]);
  });

  it('opens a new window after windowMs', async () => {
    const { t, limiter } = setup();
    for (let i = 0; i < 4; i++) await limiter.allow('u1', RULE);
    expect(await limiter.allow('u1', RULE)).toBe(false);
    t.now += 1001;
    expect(await limiter.allow('u1', RULE)).toBe(true);
  });

  it('keeps keys independent', async () => {
    const { limiter } = setup();
    for (let i = 0; i < 4; i++) await limiter.allow('u1', RULE);
    expect(await limiter.allow('u2', RULE)).toBe(true);
  });

  it('fails open when the store is down', async () => {
    const { kv, limiter } = setup();
    kv.failWith = new Error('redis down');
    expect(await limiter.allow('u1', { max: 0, windowMs: 1000 })).toBe(true);
    expect(await limiter.allow('u1', { max: 0, windowMs: 1000 })).toBe(true);
  });
});
