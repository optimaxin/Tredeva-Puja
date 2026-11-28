import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSocketFactory } from "@/test/fake-realtime";
import { createRealtimeClient, RealtimeError } from "./client";
import { isTransportFailure, toApiError } from "./errors";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

async function connected(
  opts: { getToken?: (f: boolean) => Promise<string | null> } = {},
) {
  const fake = fakeSocketFactory();
  const client = createRealtimeClient({
    url: "https://api.example.test",
    socketFactory: fake.factory,
    getToken: opts.getToken ?? (async () => "tok-1"),
    retryBaseMs: 1000,
    ackTimeoutMs: 1000,
  });
  client.connect();
  await vi.advanceTimersByTimeAsync(0);
  return { ...fake, client };
}

describe("realtime client", () => {
  it("connects with the socket.io path and a token function (fresh token each attempt)", async () => {
    const tokens = ["tok-1", "tok-2"];
    const getToken = vi.fn(async () => tokens.shift() ?? null);
    const { options, handshakeAuth, socket, client } = await connected({ getToken });
    expect(options().path).toBe("/socket.io");
    expect(options().transports).toContain("websocket");
    expect(options().autoConnect).toBe(false);
    expect(options().reconnection).toBe(true);
    expect(socket.connect).toHaveBeenCalledTimes(1);
    expect(client.status()).toBe("connecting");
    expect(await handshakeAuth()).toEqual({ token: "tok-1" });
    expect(await handshakeAuth()).toEqual({ token: "tok-2" });
    expect(getToken).toHaveBeenNthCalledWith(1, false);
  });

  it("tracks the connection status and tells subscribers", async () => {
    const { socket, client } = await connected();
    const seen: string[] = [];
    client.subscribeStatus(() => seen.push(client.status()));
    socket.connected = true;
    socket.fire("connect");
    socket.connected = false;
    socket.fire("disconnect");
    socket.fire("connect");
    expect(seen).toEqual(["connected", "reconnecting", "connected"]);
  });

  it("delivers typed server events to subscribers until they unsubscribe", async () => {
    const { socket, client } = await connected();
    const handler = vi.fn();
    const off = client.on("booking.status", handler);
    const payload = {
      bookingId: "b1",
      status: "pandit_en_route",
      at: "2026-12-01T03:00:00Z",
    };
    socket.fire("booking.status", payload);
    off();
    socket.fire("booking.status", payload);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith(payload);
  });

  it("joins booking rooms refcounted and re-joins them after every reconnect", async () => {
    const { socket, client } = await connected();
    socket.connected = true;
    socket.fire("connect");
    const leaveA = client.joinBooking("b1");
    const leaveB = client.joinBooking("b1");
    client.joinBooking("b2");
    expect(socket.sent("booking.join")).toEqual([
      { bookingId: "b1" },
      { bookingId: "b2" },
    ]);
    leaveA();
    leaveA(); // a second call is ignored
    expect(socket.sent("booking.leave")).toEqual([]);
    leaveB();
    expect(socket.sent("booking.leave")).toEqual([{ bookingId: "b1" }]);
    socket.emitted.length = 0;
    socket.fire("connect"); // reconnected
    expect(socket.sent("booking.join")).toEqual([{ bookingId: "b2" }]);
  });

  it("sends chat over the socket and resolves with the stored message", async () => {
    const { socket, client } = await connected();
    socket.connected = true;
    const promise = client.sendChat("b1", "hello", "cid-1");
    expect(socket.sent("chat.send")).toEqual([
      { bookingId: "b1", body: "hello", clientId: "cid-1" },
    ]);
    socket.ack("chat.send", { ok: true, message: { id: "m1" } });
    await expect(promise).resolves.toEqual({ id: "m1" });
  });

  it("rejects with the server's code on an error ack, and on timeout or no socket", async () => {
    const { socket, client } = await connected();
    socket.connected = true;
    const refused = client.sendChat("b1", "x", "c");
    socket.ack("chat.send", { error: { code: "CHAT_CLOSED", message: "closed" } });
    await expect(refused).rejects.toMatchObject({ code: "CHAT_CLOSED" });

    const slow = client.sendPing({ bookingId: "b1", lat: 1, lng: 2, ts: 3 });
    const caught = slow.catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(1001);
    expect(await caught).toMatchObject({ code: "TIMEOUT" });

    socket.connected = false;
    await expect(client.sendChat("b1", "x", "c")).rejects.toMatchObject({
      code: "NOT_CONNECTED",
    });
  });

  it("retries a refused handshake with backoff and a forced token refresh", async () => {
    const getToken = vi.fn(async () => "tok");
    const { options, socket, client } = await connected({ getToken });
    socket.connect.mockClear();
    socket.fire("connect_error", { data: { code: "UNAUTHENTICATED" } });
    expect(client.status()).toBe("reconnecting");
    await vi.advanceTimersByTimeAsync(999);
    expect(socket.connect).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(socket.connect).toHaveBeenCalledTimes(1);
    await new Promise<void>((resolve) => options().auth(() => resolve()));
    expect(getToken).toHaveBeenLastCalledWith(true);
    // The next attempt after a good token no longer forces a refresh.
    await new Promise<void>((resolve) => options().auth(() => resolve()));
    expect(getToken).toHaveBeenLastCalledWith(false);
  });

  it("stops for a revoked token or a deleted account", async () => {
    const { socket, client } = await connected();
    socket.connect.mockClear();
    socket.fire("connect_error", { data: { code: "TOKEN_REVOKED" } });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(socket.connect).not.toHaveBeenCalled();
    expect(client.status()).toBe("idle");
  });

  it("disconnect() stops retries and leaves the socket closed", async () => {
    const { socket, client } = await connected();
    socket.connect.mockClear();
    socket.fire("connect_error", { data: { code: "UNAUTHENTICATED" } });
    client.disconnect();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(socket.connect).not.toHaveBeenCalled();
    expect(socket.disconnect).toHaveBeenCalled();
    expect(client.status()).toBe("idle");
  });
});

describe("realtime errors", () => {
  it("maps a socket ack error to the HTTP error type and spots transport failures", () => {
    const mapped = toApiError(new RealtimeError("CHAT_CLOSED", "closed")) as {
      code: string;
    };
    expect(mapped.code).toBe("CHAT_CLOSED");
    expect(
      (toApiError(new RealtimeError("RATE_LIMITED", "x")) as { code: string }).code,
    ).toBe("RATE_LIMITED");
    expect((toApiError(new RealtimeError("WEIRD", "x")) as { code: string }).code).toBe(
      "UNKNOWN",
    );
    const plain = new Error("plain");
    expect(toApiError(plain)).toBe(plain);
    expect(isTransportFailure(new RealtimeError("TIMEOUT", "x"))).toBe(true);
    expect(isTransportFailure(new RealtimeError("CHAT_CLOSED", "x"))).toBe(false);
  });
});
