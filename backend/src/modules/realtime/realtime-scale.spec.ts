import { createServer } from 'node:http';
import type { Env } from '../../config/env.schema.js';
import { validateEnv } from '../../config/env.js';
import { RealtimeGateway } from './realtime.gateway.js';

const env = (over: Record<string, string> = {}): Env => validateEnv({ APP_ENV: 'dev', ...over });

function gateway(e: Env, redis: unknown = null): RealtimeGateway {
  return new RealtimeGateway(
    e,
    {} as never,
    {} as never,
    { list: () => [] } as never,
    {} as never,
    redis as never,
  );
}

describe('SOCKET_ROLE env', () => {
  it('defaults to all with no drain', () => {
    const e = env();
    expect(e.SOCKET_ROLE).toBe('all');
    expect(e.SHUTDOWN_DRAIN_MS).toBe(0);
  });
  it('rejects an unknown role', () => {
    expect(() => env({ SOCKET_ROLE: 'edge' })).toThrow();
  });
  it('api role needs Redis, realtime does not', () => {
    expect(() => env({ SOCKET_ROLE: 'api' })).toThrow(/REDIS_URL/);
    expect(env({ SOCKET_ROLE: 'api', REDIS_URL: 'redis://r:6379' }).SOCKET_ROLE).toBe('api');
    expect(env({ SOCKET_ROLE: 'realtime' }).SOCKET_ROLE).toBe('realtime');
  });
  it('bounds the drain delay', () => {
    expect(env({ SHUTDOWN_DRAIN_MS: '10000' }).SHUTDOWN_DRAIN_MS).toBe(10000);
    expect(() => env({ SHUTDOWN_DRAIN_MS: '600000' })).toThrow();
  });
});

describe('RealtimeGateway emit-only (SOCKET_ROLE=api)', () => {
  it('serves no sockets but still publishes without throwing', async () => {
    const http = createServer();
    const gw = gateway(env({ SOCKET_ROLE: 'api', REDIS_URL: 'redis://r:6379' }));
    await gw.attach(http);
    expect(gw.server).not.toBeNull();
    // No Socket.IO listener was added to the HTTP server: /socket.io is not served by this process.
    expect(http.listenerCount('request')).toBe(0);
    expect(() => gw.emitToBooking('b1', 'booking.status', { a: 1 })).not.toThrow();
    expect(() => gw.emitToUser('u1', 'x', {})).not.toThrow();
    await gw.onApplicationShutdown();
    expect(gw.server).toBeNull();
  });
});

describe('RealtimeGateway emit-only for the split worker process', () => {
  it('attachEmitOnly works without an HTTP server and shuts down without touching an engine', async () => {
    const gw = gateway(env());
    await gw.attachEmitOnly();
    expect(gw.server).not.toBeNull();
    expect(() => gw.emitToRooms(['booking:b'], 'e', {})).not.toThrow();
    await expect(gw.onApplicationShutdown()).resolves.toBeUndefined();
  });
});

describe('RealtimeGateway shutdown in a cluster', () => {
  it('disconnects only its own sockets (io.local), never the whole cluster', async () => {
    const gw = gateway(env());
    const local = { disconnectSockets: vi.fn() };
    const io = { local, disconnectSockets: vi.fn(), engine: { close: vi.fn() } };
    (gw as unknown as { io: unknown }).io = io;
    await gw.onApplicationShutdown();
    expect(local.disconnectSockets).toHaveBeenCalledWith(true);
    expect(io.disconnectSockets).not.toHaveBeenCalled();
    expect(io.engine.close).toHaveBeenCalled();
  });
});
