import { describe, expect, it, vi } from "vitest";
import { createRealtimeClient, RealtimeError, type SocketLike, type SocketOptions } from "@tredeva/app-kit/src/realtime";

class FakeSocket implements SocketLike {
  connected = false;
  handlers = new Map<string, ((...a: never[]) => void)[]>();
  emitted: { event: string; args: unknown[] }[] = [];
  ackReply: unknown = { ok: true };
  constructor(public options: SocketOptions) {}
  on(event: string, l: (...a: never[]) => void) { this.handlers.set(event, [...(this.handlers.get(event) ?? []), l]); return this; }
  off() { return this; }
  emit(event: string, ...args: unknown[]) {
    this.emitted.push({ event, args });
    const cb = args[args.length - 1];
    if (typeof cb === "function") (cb as (r: unknown) => void)(this.ackReply);
    return this;
  }
  connect() { this.connected = true; this.fire("connect"); return this; }
  disconnect() { this.connected = false; this.fire("disconnect"); return this; }
  fire(event: string, ...a: unknown[]) { this.handlers.get(event)?.forEach((h) => (h as (...x: unknown[]) => void)(...a)); }
}

async function setup(getToken = vi.fn(async () => "tok")) {
  let sock!: FakeSocket;
  const client = createRealtimeClient({ url: "https://api.test", getToken, socketFactory: (_u, o) => (sock = new FakeSocket(o)) });
  client.connect();
  await vi.waitFor(() => expect(sock).toBeDefined());
  return { client, sock, getToken };
}

describe("realtime client", () => {
  it("connects with a token read through a function on every handshake", async () => {
    const { sock, client, getToken } = await setup();
    expect(client.status()).toBe("connected");
    const cb = vi.fn();
    sock.options.auth(cb);
    await vi.waitFor(() => expect(cb).toHaveBeenCalledWith({ token: "tok" }));
    expect(getToken).toHaveBeenCalledWith(false);
  });

  it("forces a token refresh after a refused handshake, and stops on a revoked token", async () => {
    const { sock, client, getToken } = await setup();
    sock.fire("connect_error", { data: { code: "TOKEN_EXPIRED" } });
    expect(client.status()).toBe("reconnecting");
    sock.options.auth(() => undefined);
    await vi.waitFor(() => expect(getToken).toHaveBeenLastCalledWith(true));
    sock.fire("connect_error", { data: { code: "TOKEN_REVOKED" } });
    expect(client.status()).toBe("idle");
  });

  it("refcounts booking rooms and re-joins after a reconnect", async () => {
    const { sock, client } = await setup();
    const leaveA = client.joinBooking("b1");
    const leaveB = client.joinBooking("b1");
    expect(sock.emitted.filter((e) => e.event === "booking.join")).toHaveLength(1);
    leaveA();
    expect(sock.emitted.some((e) => e.event === "booking.leave")).toBe(false);
    sock.emitted.length = 0;
    sock.fire("connect");
    expect(sock.emitted.map((e) => e.event)).toEqual(["booking.join"]);
    leaveB();
    leaveB();
    expect(sock.emitted.filter((e) => e.event === "booking.leave")).toHaveLength(1);
  });

  it("dispatches server events to subscribers and unsubscribes", async () => {
    const { sock, client } = await setup();
    const h = vi.fn();
    const off = client.on("tracking.location", h);
    sock.fire("tracking.location", { bookingId: "b", lat: 1, lng: 2, ts: "t" });
    off();
    sock.fire("tracking.location", { bookingId: "b", lat: 3, lng: 4, ts: "t" });
    expect(h).toHaveBeenCalledTimes(1);
  });

  it("resolves chat.send with the stored message and rejects with a RealtimeError on an error ack", async () => {
    const { sock, client } = await setup();
    sock.ackReply = { ok: true, message: { id: "m1" } };
    await expect(client.sendChat("b1", "hello", "c1")).resolves.toEqual({ id: "m1" });
    sock.ackReply = { error: { code: "CHAT_CLOSED", message: "closed" } };
    await expect(client.sendChat("b1", "hello", "c2")).rejects.toMatchObject({ code: "CHAT_CLOSED" });
    sock.connected = false;
    await expect(client.sendChat("b1", "x", "c3")).rejects.toBeInstanceOf(RealtimeError);
  });

  it("can reconnect after a disconnect", async () => {
    let created = 0;
    const client = createRealtimeClient({ url: "u", getToken: async () => "t", socketFactory: (_u, o) => (created++, new FakeSocket(o)) });
    client.connect();
    await vi.waitFor(() => expect(client.status()).toBe("connected"));
    client.disconnect();
    expect(client.status()).toBe("idle");
    client.connect();
    await vi.waitFor(() => expect(client.status()).toBe("connected"));
    expect(created).toBe(2);
  });
});
