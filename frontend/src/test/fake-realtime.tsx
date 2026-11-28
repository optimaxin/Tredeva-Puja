import type { ReactNode } from "react";
import { vi } from "vitest";
import { RealtimeProvider } from "@/components/realtime/realtime-provider";
import type { ChatMessage } from "@/lib/api/conversation";
import type {
  RealtimeClient,
  SocketFactory,
  SocketLike,
  SocketOptions,
} from "@/lib/realtime/client";
import type {
  ConnectionStatus,
  ServerEventName,
  ServerEvents,
} from "@/lib/realtime/events";

/** A socket.io-client stand-in: records emits, lets a test fire server events. */
export class FakeSocket implements SocketLike {
  connected = false;
  emitted: { event: string; args: unknown[] }[] = [];
  private listeners = new Map<string, Set<(...args: never[]) => void>>();
  connect = vi.fn(() => undefined);
  disconnect = vi.fn(() => {
    this.connected = false;
  });

  on(event: string, listener: (...args: never[]) => void) {
    const set = this.listeners.get(event) ?? new Set();
    set.add(listener);
    this.listeners.set(event, set);
    return this;
  }
  off(event: string, listener?: (...args: never[]) => void) {
    if (listener) this.listeners.get(event)?.delete(listener);
    else this.listeners.delete(event);
    return this;
  }
  emit(event: string, ...args: unknown[]) {
    this.emitted.push({ event, args });
    return this;
  }
  /** Fires a server -> client event (or a lifecycle event such as "connect"). */
  fire(event: string, ...args: unknown[]) {
    this.listeners
      .get(event)
      ?.forEach((fn) => (fn as (...a: unknown[]) => void)(...args));
  }
  /** Answers the most recent emit of `event` through its ack callback. */
  ack(event: string, reply: unknown) {
    const last = [...this.emitted].reverse().find((e) => e.event === event);
    const cb = last?.args.find((a) => typeof a === "function") as
      ((r: unknown) => void) | undefined;
    cb?.(reply);
  }
  sent(event: string) {
    return this.emitted.filter((e) => e.event === event).map((e) => e.args[0]);
  }
}

/** A factory that hands out one FakeSocket and keeps its options (to call `auth`). */
export function fakeSocketFactory() {
  const socket = new FakeSocket();
  let options: SocketOptions | null = null;
  const factory: SocketFactory = (_url, opts) => {
    options = opts;
    return socket;
  };
  return {
    socket,
    factory,
    options: () => options as SocketOptions,
    /** Runs the `auth` callback the way socket.io does on each connection attempt. */
    handshakeAuth: () =>
      new Promise<{ token: string }>((resolve) => options!.auth(resolve)),
  };
}

/** A RealtimeClient double for component tests. */
export class FakeRealtimeClient implements RealtimeClient {
  state: ConnectionStatus = "connected";
  joined: string[] = [];
  left: string[] = [];
  private statusListeners = new Set<() => void>();
  private handlers = new Map<string, Set<(payload: never) => void>>();
  connect = vi.fn();
  disconnect = vi.fn();
  sendChat = vi.fn<RealtimeClient["sendChat"]>(async (bookingId, body, clientId) =>
    chatMessage({ id: `sent-${clientId}`, bookingId, body, mine: true }),
  );
  sendPing = vi.fn<RealtimeClient["sendPing"]>(async () => undefined);

  status = () => this.state;
  subscribeStatus = (listener: () => void) => {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  };
  setStatus(next: ConnectionStatus) {
    this.state = next;
    this.statusListeners.forEach((fn) => fn());
  }
  on<E extends ServerEventName>(event: E, handler: (payload: ServerEvents[E]) => void) {
    const set = this.handlers.get(event) ?? new Set();
    set.add(handler as (payload: never) => void);
    this.handlers.set(event, set);
    return () => {
      set.delete(handler as (payload: never) => void);
    };
  }
  joinBooking(bookingId: string) {
    this.joined.push(bookingId);
    return () => {
      this.left.push(bookingId);
    };
  }
  /** Delivers a server event to every subscriber. */
  emit<E extends ServerEventName>(event: E, payload: ServerEvents[E]) {
    this.handlers.get(event)?.forEach((fn) => fn(payload as never));
  }
}

export const chatMessage = (over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: "m1",
  bookingId: "b1",
  senderRole: "pandit",
  body: "Namaste",
  flagged: false,
  masked: false,
  createdAt: "2026-12-01T03:00:00.000Z",
  mine: false,
  purged: false,
  ...over,
});

/** Wraps `children` in a RealtimeProvider backed by `client` (the session is mocked by the test). */
export function withRealtime(client: RealtimeClient | undefined, children: ReactNode) {
  return <RealtimeProvider client={client}>{children}</RealtimeProvider>;
}
