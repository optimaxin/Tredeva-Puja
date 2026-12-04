/**
 * Realtime client over Socket.IO, ported from frontend/src/lib/realtime/client.ts (same protocol, docs/PHASE6_CONTRACT.md
 * decision 9). Framework-free so it is testable with a fake socket; React wiring is in realtime-provider.tsx.
 *
 * - The handshake `auth` is a FUNCTION returning a fresh Firebase ID token, so every (re)connect sends a valid one.
 * - A refused handshake (expired token) is not retried by socket.io itself: we retry with backoff and force a refresh.
 *   TOKEN_REVOKED / USER_NOT_FOUND stop retrying.
 * - Booking rooms are refcounted and re-joined after each (re)connect.
 * - Callers keep a polling fallback: `status()` says when the socket is not live.
 * - The client only ever sends `booking.join`, `booking.leave`, `tracking.ping` and `chat.send`.
 */

export type ConnectionStatus = "idle" | "connecting" | "connected" | "reconnecting";

export interface SocketLike {
  connected: boolean;
  on(event: string, listener: (...args: never[]) => void): unknown;
  off(event: string, listener?: (...args: never[]) => void): unknown;
  emit(event: string, ...args: unknown[]): unknown;
  connect(): unknown;
  disconnect(): unknown;
}

export interface SocketOptions {
  path: string;
  autoConnect: boolean;
  transports: string[];
  reconnection: boolean;
  reconnectionDelay: number;
  reconnectionDelayMax: number;
  auth: (cb: (data: { token: string }) => void) => void;
}
export type SocketFactory = (url: string, options: SocketOptions) => SocketLike;

export class RealtimeError extends Error {
  readonly code: string;
  readonly details?: unknown;
  constructor(code: string, message: string, details?: unknown) {
    super(message);
    this.name = "RealtimeError";
    this.code = code;
    this.details = details;
  }
}

export type SocketAck<T extends object = object> =
  | ({ ok: true } & T)
  | { error: { code: string; message: string; details?: unknown } };

/** Server -> client events the apps listen for. Payload types are owned by each app (generic `E`). */
export const SERVER_EVENT_NAMES = [
  "offer.new",
  "offer.expired",
  "booking.status",
  "tracking.location",
  "tracking.eta",
  "tracking.stale",
  "chat.message",
  "chat.closed",
  "call.incoming",
  "notification.new",
] as const;
export type ServerEventName = (typeof SERVER_EVENT_NAMES)[number];

export interface RealtimeClient<E extends Record<string, unknown> = Record<string, unknown>> {
  status(): ConnectionStatus;
  subscribeStatus(listener: () => void): () => void;
  connect(): void;
  disconnect(): void;
  on<K extends keyof E & string>(event: K, handler: (payload: E[K]) => void): () => void;
  /** Joins `booking:<id>` (refcounted, re-joined after reconnects). Returns the leave function. */
  joinBooking(bookingId: string): () => void;
  /** `chat.send`: resolves with the stored message, rejects with RealtimeError. */
  sendChat<M = unknown>(bookingId: string, body: string, clientId: string): Promise<M>;
  /** `tracking.ping` (pandit app): resolves on ack, rejects with RealtimeError (e.g. TRACKING_NOT_ACTIVE). */
  sendPing(ping: { bookingId: string; lat: number; lng: number; accuracy?: number; ts: number }): Promise<void>;
}

export interface RealtimeClientOptions {
  url: string;
  getToken: (forceRefresh: boolean) => Promise<string | null>;
  /** Defaults to socket.io-client's `io`, loaded on first connect. */
  socketFactory?: SocketFactory;
  ackTimeoutMs?: number;
  retryBaseMs?: number;
}

const STOP_CODES = new Set(["TOKEN_REVOKED", "USER_NOT_FOUND"]);
const RETRY_CAP_MS = 60_000;

async function defaultFactory(): Promise<SocketFactory> {
  const { io } = await import("socket.io-client");
  return (url, options) => io(url, options) as unknown as SocketLike;
}

export function createRealtimeClient<E extends Record<string, unknown> = Record<string, unknown>>(
  options: RealtimeClientOptions,
): RealtimeClient<E> {
  const { url, getToken, ackTimeoutMs = 8000, retryBaseMs = 2000 } = options;

  let socket: SocketLike | null = null;
  let status: ConnectionStatus = "idle";
  let wanted = false;
  let forceRefresh = false;
  let retries = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  const statusListeners = new Set<() => void>();
  const handlers = new Map<string, Set<(payload: never) => void>>();
  const rooms = new Map<string, number>();

  const setStatus = (next: ConnectionStatus) => {
    if (status === next) return;
    status = next;
    statusListeners.forEach((fn) => fn());
  };
  const joinAll = () => rooms.forEach((_n, id) => socket?.emit("booking.join", { bookingId: id }));
  const dispatch = (event: string) => (payload: never) => handlers.get(event)?.forEach((fn) => fn(payload));

  function scheduleRetry() {
    if (!wanted) return;
    clearTimeout(retryTimer);
    const delay = Math.min(retryBaseMs * 2 ** retries, RETRY_CAP_MS);
    retries += 1;
    retryTimer = setTimeout(() => {
      if (wanted) socket?.connect();
    }, delay);
  }

  function onConnectError(error: { data?: { code?: string } }) {
    const code = error?.data?.code;
    if (code && STOP_CODES.has(code)) {
      wanted = false;
      setStatus("idle");
      return;
    }
    forceRefresh = true;
    setStatus("reconnecting");
    if (code) scheduleRetry();
  }

  async function open() {
    if (socket) return;
    const factory = options.socketFactory ?? (await defaultFactory());
    if (!wanted || socket) return;
    const created = factory(url, {
      path: "/socket.io",
      autoConnect: false,
      transports: ["websocket", "polling"],
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 15_000,
      auth: (cb) => {
        const force = forceRefresh;
        forceRefresh = false;
        getToken(force).then(
          (token) => cb({ token: token ?? "" }),
          () => cb({ token: "" }),
        );
      },
    });
    socket = created;
    created.on("connect", (() => {
      retries = 0;
      setStatus("connected");
      joinAll();
    }) as () => void);
    created.on("disconnect", (() => setStatus(wanted ? "reconnecting" : "idle")) as () => void);
    created.on("connect_error", onConnectError as (e: never) => void);
    for (const name of SERVER_EVENT_NAMES) created.on(name, dispatch(name));
    created.connect();
  }

  function ack<T extends object>(event: string, payload: unknown): Promise<{ ok: true } & T> {
    return new Promise((resolve, reject) => {
      if (!socket?.connected) {
        reject(new RealtimeError("NOT_CONNECTED", "The live connection is not ready"));
        return;
      }
      const timer = setTimeout(() => reject(new RealtimeError("TIMEOUT", "No answer from the server")), ackTimeoutMs);
      socket.emit(event, payload, (reply: SocketAck<T>) => {
        clearTimeout(timer);
        if (reply && "error" in reply) {
          reject(new RealtimeError(reply.error.code, reply.error.message, reply.error.details));
        } else {
          resolve(reply as { ok: true } & T);
        }
      });
    });
  }

  return {
    status: () => status,
    subscribeStatus(listener) {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },
    connect() {
      if (wanted) return;
      wanted = true;
      retries = 0;
      setStatus("connecting");
      void open().catch(() => {
        wanted = false;
        setStatus("idle");
      });
    },
    disconnect() {
      wanted = false;
      clearTimeout(retryTimer);
      socket?.disconnect();
      socket = null;
      setStatus("idle");
    },
    on(event, handler) {
      const set = handlers.get(event) ?? new Set();
      set.add(handler as (payload: never) => void);
      handlers.set(event, set);
      return () => {
        set.delete(handler as (payload: never) => void);
      };
    },
    joinBooking(bookingId) {
      const count = rooms.get(bookingId) ?? 0;
      rooms.set(bookingId, count + 1);
      if (count === 0 && socket?.connected) socket.emit("booking.join", { bookingId });
      let left = false;
      return () => {
        if (left) return;
        left = true;
        const now = (rooms.get(bookingId) ?? 1) - 1;
        if (now > 0) {
          rooms.set(bookingId, now);
          return;
        }
        rooms.delete(bookingId);
        if (socket?.connected) socket.emit("booking.leave", { bookingId });
      };
    },
    async sendChat<M>(bookingId: string, body: string, clientId: string) {
      const reply = await ack<{ message: M }>("chat.send", { bookingId, body, clientId });
      return reply.message;
    },
    async sendPing(ping) {
      await ack("tracking.ping", ping);
    },
  };
}
