import { Logger } from '@nestjs/common';
import { RedisThrottlerStorage, type RedisEval } from './redis-throttler.storage.js';

describe('RedisThrottlerStorage', () => {
  beforeAll(() => Logger.overrideLogger(false));

  it('maps the Lua result to a throttler record (ms -> s)', async () => {
    const redis: RedisEval = { eval: () => Promise.resolve([3, 41_200, 0, 0]) };
    const storage = new RedisThrottlerStorage(redis);
    expect(await storage.increment('ip', 60_000, 10, 60_000, 'default')).toEqual({
      totalHits: 3,
      timeToExpire: 42,
      isBlocked: false,
      timeToBlockExpire: 0,
    });
  });

  it('reports a blocked client with the block time remaining', async () => {
    const redis: RedisEval = { eval: () => Promise.resolve([11, 30_000, 1, 59_001]) };
    const res = await new RedisThrottlerStorage(redis).increment(
      'ip',
      60_000,
      10,
      60_000,
      'default',
    );
    expect(res).toMatchObject({ isBlocked: true, timeToBlockExpire: 60, totalHits: 11 });
  });

  it('namespaces keys and passes ttl/limit/block to the script', async () => {
    const spy = vi.fn().mockResolvedValue([1, 1000, 0, 0]);
    await new RedisThrottlerStorage({ eval: spy }, 'rl').increment('abc', 5000, 7, 9000, 'auth');
    const args = spy.mock.calls[0] as unknown[];
    expect(args.slice(1)).toEqual([2, 'rl:auth:abc', 'rl:auth:abc:blocked', 5000, 7, 9000]);
  });

  it('fails open when Redis is unavailable', async () => {
    const redis: RedisEval = { eval: () => Promise.reject(new Error('ECONNREFUSED')) };
    const res = await new RedisThrottlerStorage(redis).increment('ip', 60_000, 10, 0, 'default');
    expect(res.isBlocked).toBe(false);
  });
});
