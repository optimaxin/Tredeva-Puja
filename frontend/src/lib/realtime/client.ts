/**
 * Realtime client over Socket.IO (docs/PHASE6_CONTRACT.md decision 9). Framework-free so it can be
 * tested with a fake socket.
 *
 * - Handshake auth is the Firebase ID token, read through `auth` as a FUNCTION, so every connection
 *   attempt (including each automatic reconnect) sends a fresh token.
 * - When the server refuses the handshake (an expired token), Socket.IO does not retry by itself:
 *   we retry with backoff and force a token refresh. A revoked token or deleted account stops.
 * - Booking rooms are refcounted and re-joined after every (re)connect.
 * - Callers must keep a polling fallback: `status()` tells them when the socket is not live.
 */
import { getApiBaseUrl } from "@/lib/api/client";
import { getCurrentIdToken } from "@/lib/firebase/client";
import type { ChatMessage } from "@/lib/api/conversation";
import type {
  ConnectionStatus,
  ServerEventName,
  ServerEvents,
  SocketAck,
  TrackingPing,
} from "./events";

/** The slice of a socket.io-client `Socket` this module uses (also what tests fake). */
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

export interface RealtimeClient {
  status(): ConnectionStatus;
  subscribeStatus(listener: () => void): () => void;
  connect(): void;
  disconnect(): void;
  on<E extends ServerEventName>(
    event: E,
    handler: (payload: ServerEvents[E]) => void,
  ): () => void;
  /** Joins `booking:<id>` (refcounted, re-joined after reconnects). Returns the leave function. */
  joinBooking(bookingId: string): () => void;
  /** `chat.send`: resolves with the stored message, rejects with RealtimeError. */
  sendChat(bookingId: string, body: string, clientId: string): Promise<ChatMessage>;
  /** `tracking.ping`: resolves on ack, rejects with RealtimeError (e.g. TRACKING_NOT_ACTIVE). */
  sendPing(ping: TrackingPing): Promise<void>;
}

export interface RealtimeClientOptions {
  url?: string;
  getToken?: (forceRefresh: boolean) => Promise<string | null>;
  /** Defaults to socket.io-client's `io`, loaded on first connect. */
  socketFactory?: SocketFactory;
  ackTimeoutMs?: number;
  /** Delay before re-trying after a refused handshake (doubles, capped). */
  retryBaseMs?: number;
}

const STOP_CODES = new Set(["TOKEN_REVOKED", "USER_NOT_FOUND"]);
const RETRY_CAP_MS = 60_000;

async function defaultFactory(): Promise<SocketFactory> {
  const { io } = await import("socket.io-client");
  return (url, options) => io(url, options) as unknown as SocketLike;
}

export function createRealtimeClient(
  options: RealtimeClientOptions = {},
): RealtimeClient {
  const {
    url = getApiBaseUrl(),
    getToken = (force: boolean) => getCurrentIdToken(force),
    ackTimeoutMs = 8000,
    retryBaseMs = 2000,
  } = options;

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

  const joinAll = () =>
    rooms.forEach((_n, id) => socket?.emit("booking.join", { bookingId: id }));

  const dispatch = (event: string) => (payload: never) =>
    handlers.get(event)?.forEach((fn) => fn(payload));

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
    // The handshake was refused (or the network is down): a token problem is the common case.
    forceRefresh = true;
    setStatus("reconnecting");
    // Socket.IO keeps retrying transport errors by itself; a refused handshake it does not.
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
    created.on("disconnect", (() =>
      setStatus(wanted ? "reconnecting" : "idle")) as () => void);
    created.on("connect_error", onConnectError as (e: never) => void);
    for (const name of EVENT_NAMES) created.on(name, dispatch(name));
    created.connect();
  }

  function ack<T extends object>(
    event: string,
    payload: unknown,
  ): Promise<{ ok: true } & T> {
    return new Promise((resolve, reject) => {
      if (!socket?.connected) {
        reject(new RealtimeError("NOT_CONNECTED", "The live connection is not ready"));
        return;
      }
      const timer = setTimeout(
        () => reject(new RealtimeError("TIMEOUT", "No answer from the server")),
        ackTimeoutMs,
      );
      socket.emit(event, payload, (reply: SocketAck<T>) => {
        clearTimeout(timer);
        if (reply && "error" in reply) {
          reject(
            new RealtimeError(reply.error.code, reply.error.message, reply.error.details),
          );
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
      if (count === 0 && socket?.connected) {
        socket.emit("booking.join", { bookingId });
      }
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
    async sendChat(bookingId, body, clientId) {
      const reply = await ack<{ message: ChatMessage }>("chat.send", {
        bookingId,
        body,
        clientId,
      });
      return reply.message;
    },
    async sendPing(ping) {
      await ack("tracking.ping", ping);
    },
  };
}

const EVENT_NAMES: ServerEventName[] = [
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
];
