import { Inject, Injectable, Logger, Optional, type OnApplicationShutdown } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { createAdapter } from '@socket.io/redis-adapter';
import type { Server as HttpServer } from 'node:http';
import type { Redis } from 'ioredis';
import { Server, type Socket } from 'socket.io';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import { REDIS_CLIENT } from '../../redis/redis.module.js';
import { AUTH_USER_DIRECTORY, type AuthUserDirectory } from '../auth/auth.guard.js';
import type { AuthUser } from '../auth/auth.types.js';
import { TOKEN_VERIFIER, type TokenVerifier } from '../auth/token-verifier.js';
import { ackError, InboundRegistry, type Ack, type InboundSpec } from './inbound.js';
import { RateLimiter } from './rate-limiter.js';
import {
  DEFAULT_DEV_SOCKET_ORIGINS,
  FLOOD_MAX_EVENTS,
  FLOOD_WINDOW_MS,
  HANDSHAKE_LIMIT,
  USER_REFRESH_MS,
} from './realtime.constants.js';
import {
  bookingRoom,
  REALTIME_PUBLISHER,
  RealtimePublisherDelegate,
  userRoom,
  type RealtimePublisher,
} from './realtime-publisher.js';
import { authenticateSocket, HandshakeError } from './socket-auth.js';

interface SocketData {
  user: AuthUser;
  loadedAt: number;
  floodStart: number;
  floodCount: number;
}
type RtSocket = Socket<never, never, never, SocketData>;
type AckFn = (ack: Ack) => void;

const REDIS_READY_WAIT_MS = 3000;

/**
 * The Socket.IO server, hand-wired onto the Nest HTTP server (`attach`). It is NOT a @nestjs/websockets gateway: the
 * global default-deny AuthGuard / throttler APP_GUARDs would refuse every ws context, and the handshake needs the
 * same token verification as HTTP, not a guard. Behaviour:
 *  - handshake: Firebase ID token (`auth.token`), same verifier + fresh DB user as HTTP; joins `user:<id>`;
 *  - inbound events come only from the InboundRegistry (zod-validated, rate limited); everything else is ignored;
 *  - Redis adapter when REDIS_URL is set (rooms and emits span API replicas), in-memory adapter otherwise (dev only).
 */
@Injectable()
export class RealtimeGateway implements RealtimePublisher, OnApplicationShutdown {
  private readonly logger = new Logger('Realtime');
  private io: Server | null = null;
  private adapterClients: Redis[] = [];

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(TOKEN_VERIFIER) private readonly verifier: TokenVerifier,
    @Inject(AUTH_USER_DIRECTORY) private readonly directory: AuthUserDirectory,
    private readonly registry: InboundRegistry,
    private readonly limiter: RateLimiter,
    @Optional() @Inject(REDIS_CLIENT) private readonly redis: Redis | null,
    @Optional() @Inject(REALTIME_PUBLISHER) private readonly delegate?: RealtimePublisherDelegate,
  ) {}

  get server(): Server | null {
    return this.io;
  }

  allowedOrigins(): string[] {
    const own = this.env.SOCKET_CORS_ORIGINS;
    if (own.length > 0) return own;
    return this.env.CORS_ORIGINS.length > 0 ? this.env.CORS_ORIGINS : DEFAULT_DEV_SOCKET_ORIGINS;
  }

  async attach(httpServer: HttpServer): Promise<void> {
    if (this.io) return;
    const origins = this.allowedOrigins();
    const io = new Server(httpServer, {
      path: '/socket.io',
      serveClient: false,
      maxHttpBufferSize: 16 * 1024,
      cors: { origin: origins, credentials: true },
      // A browser always sends Origin; reject foreign ones (also on the websocket upgrade, which CORS does not cover).
      allowRequest: (req, cb) => {
        const origin = req.headers.origin;
        cb(null, origin === undefined || origins.includes(origin));
      },
    });
    this.io = io;
    await this.useRedisAdapter(io);
    io.use((socket, next) => void this.handshake(socket as RtSocket, next));
    io.on('connection', (socket) => this.onConnection(socket as RtSocket));
    this.delegate?.use(this);
    this.logger.log(`socket.io attached (adapter: ${this.redis ? 'redis' : 'in-memory'})`);
  }

  private async useRedisAdapter(io: Server): Promise<void> {
    if (!this.redis) return;
    const opts = { enableOfflineQueue: true, maxRetriesPerRequest: null };
    const pub = this.redis.duplicate(opts);
    const sub = this.redis.duplicate(opts);
    this.adapterClients = [pub, sub];
    for (const c of this.adapterClients) c.on('error', () => undefined);
    await Promise.all(
      this.adapterClients.map(
        (c) =>
          new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, REDIS_READY_WAIT_MS);
            c.once('ready', () => {
              clearTimeout(timer);
              resolve();
            });
          }),
      ),
    );
    io.adapter(createAdapter(pub, sub));
  }

  private clientAddress(socket: RtSocket): string {
    const forwarded = socket.handshake.headers['x-forwarded-for'];
    const first = typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : undefined;
    return (this.env.TRUST_PROXY > 0 && first) || socket.handshake.address;
  }

  private async handshake(socket: RtSocket, next: (err?: Error) => void): Promise<void> {
    try {
      if (!(await this.limiter.allow(`hs:${this.clientAddress(socket)}`, HANDSHAKE_LIMIT))) {
        throw new HandshakeError('RATE_LIMITED');
      }
      const user = await authenticateSocket(socket, this.verifier, this.directory);
      socket.data = { user, loadedAt: Date.now(), floodStart: Date.now(), floodCount: 0 };
      next();
    } catch (err) {
      if (!(err instanceof HandshakeError)) {
        this.logger.error(`handshake failed: ${err instanceof Error ? err.message : String(err)}`);
        Sentry.captureException(err);
      }
      next(err instanceof HandshakeError ? err : new HandshakeError('AUTH_UNAVAILABLE'));
    }
  }

  private onConnection(socket: RtSocket): void {
    void socket.join(userRoom(socket.data.user.id));
    for (const spec of this.registry.list()) {
      (socket as unknown as Socket).on(spec.event, (raw: unknown, cb?: unknown) => {
        void this.dispatch(socket, spec, raw, typeof cb === 'function' ? (cb as AckFn) : undefined);
      });
    }
    // Unknown events are never handled; but they still count towards the flood guard.
    (socket as unknown as Socket).onAny(() => {
      if (this.flooding(socket)) socket.disconnect(true);
    });
  }

  private flooding(socket: RtSocket): boolean {
    const now = Date.now();
    const d = socket.data;
    if (now - d.floodStart > FLOOD_WINDOW_MS) {
      d.floodStart = now;
      d.floodCount = 0;
    }
    return ++d.floodCount > FLOOD_MAX_EVENTS;
  }

  /** The user as of at most USER_REFRESH_MS ago; null (and the socket is dropped) when the account is gone. */
  private async currentUser(socket: RtSocket): Promise<AuthUser | null> {
    const d = socket.data;
    if (Date.now() - d.loadedAt <= USER_REFRESH_MS) return d.user;
    const fresh = await this.directory.findAuthUser(d.user.firebaseUid);
    if (!fresh) {
      socket.disconnect(true);
      return null;
    }
    d.user = fresh;
    d.loadedAt = Date.now();
    return fresh;
  }

  private async dispatch(
    socket: RtSocket,
    spec: InboundSpec,
    raw: unknown,
    cb: AckFn | undefined,
  ): Promise<void> {
    const reply = (ack: Ack) => cb?.(ack);
    try {
      const user = await this.currentUser(socket);
      if (!user) return;
      if (!(await this.limiter.allow(`ev:${spec.event}:${user.id}`, spec.limit))) {
        return reply(ackError('RATE_LIMITED', 'Too many requests, slow down'));
      }
      const parsed = spec.schema.safeParse(raw);
      if (!parsed.success) {
        return reply(
          ackError('VALIDATION_ERROR', 'Invalid payload', parsed.error.issues.map((i) => i.path.join('.'))),
        );
      }
      reply(await spec.handle({ user, socket }, parsed.data));
    } catch (err) {
      reply(this.toAckError(err, spec.event));
    }
  }

  /** HttpException-style `{ code, message }` (shared services) become acks; anything else is a logged 500. */
  private toAckError(err: unknown, event: string): Ack {
    const response = (err as { getResponse?: () => unknown } | null)?.getResponse?.();
    if (response && typeof response === 'object') {
      const { code, message, details } = response as {
        code?: unknown;
        message?: unknown;
        details?: unknown;
      };
      if (typeof code === 'string') {
        return ackError(code, typeof message === 'string' ? message : code, details);
      }
    }
    this.logger.error(`inbound ${event} failed: ${err instanceof Error ? err.message : String(err)}`);
    Sentry.captureException(err, { tags: { event } });
    return ackError('INTERNAL', 'Something went wrong');
  }

  // ------------------------------------------------------------------ publishing (never throws)
  emitToUser(userId: string, event: string, payload: unknown): void {
    this.emitToRooms([userRoom(userId)], event, payload);
  }

  emitToBooking(bookingId: string, event: string, payload: unknown): void {
    this.emitToRooms([bookingRoom(bookingId)], event, payload);
  }

  /** One emit to several rooms: a socket in more than one of them receives it once. */
  emitToRooms(rooms: string[], event: string, payload: unknown): void {
    try {
      this.io?.to(rooms).emit(event, payload);
    } catch (err) {
      this.logger.warn(`emit ${event} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** True when the user has at least one connected socket on any replica (used to skip redundant notifications). */
  async isUserOnline(userId: string): Promise<boolean> {
    try {
      return ((await this.io?.in(userRoom(userId)).fetchSockets())?.length ?? 0) > 0;
    } catch {
      return false;
    }
  }

  /** Takes every socket of `userId` (on every replica) out of a booking room (pandit un-assigned, booking cancelled). */
  removeUserFromBooking(userId: string, bookingId: string): void {
    try {
      this.io?.in(userRoom(userId)).socketsLeave(bookingRoom(bookingId));
    } catch (err) {
      this.logger.warn(`socketsLeave failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async onApplicationShutdown(): Promise<void> {
    const io = this.io;
    this.io = null;
    if (io) {
      io.disconnectSockets(true);
      io.engine.close();
    }
    await Promise.all(this.adapterClients.map((c) => c.quit().catch(() => c.disconnect())));
  }
}
