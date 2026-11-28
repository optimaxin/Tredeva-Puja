import { describe, expect, it, vi } from "vitest";
import { createAdminDispatchApi } from "./admin-dispatch";
import { createConversationApi } from "./conversation";
import { IdentityApiError } from "./identity";
import { createNotificationsApi } from "./notifications";
import {
  attemptsLeftFromError,
  createPanditJobsApi,
  retryAfterFromError,
} from "./pandit-jobs";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

function setup(respond: (r: Request) => Response | Promise<Response> = () => json({})) {
  const calls: Request[] = [];
  const fetchMock = vi.fn(async (request: Request) => {
    calls.push(request);
    return respond(request);
  });
  const options = {
    baseUrl: "https://api.example.test",
    fetch: fetchMock as unknown as typeof fetch,
    getToken: async () => "tok",
    requestId: () => "req-1",
  };
  return { options, calls };
}
const url = (r: Request) => r.url.replace("https://api.example.test/api/v1", "");
const bodyOf = async (r: Request) => JSON.parse(await r.clone().text());

describe("pandit jobs API", () => {
  it("lists offers and unwraps the items", async () => {
    const { options, calls } = setup(() => json({ items: [{ id: "o1" }] }));
    expect(await createPanditJobsApi(options).offers()).toEqual([{ id: "o1" }]);
    expect(calls[0]!.method).toBe("GET");
    expect(url(calls[0]!)).toBe("/pandit/jobs/offers");
    expect(calls[0]!.headers.get("Authorization")).toBe("Bearer tok");
  });

  it("accepts and rejects an offer; empty note is not sent", async () => {
    const { options, calls } = setup(() => json({}));
    const api = createPanditJobsApi(options);
    await api.accept("o 1");
    await api.reject("o1", { reason: "busy", note: "  " });
    await api.reject("o1", { reason: "other", note: " too late " });
    expect(url(calls[0]!)).toBe("/pandit/jobs/offers/o%201/accept");
    expect(calls[0]!.method).toBe("POST");
    expect(url(calls[1]!)).toBe("/pandit/jobs/offers/o1/reject");
    expect(await bodyOf(calls[1]!)).toEqual({ reason: "busy" });
    expect(await bodyOf(calls[2]!)).toEqual({ reason: "other", note: "too late" });
  });

  it("returns undefined for the 204 reject", async () => {
    const { options } = setup(() => new Response(null, { status: 204 }));
    await expect(
      createPanditJobsApi(options).reject("o1", { reason: "busy" }),
    ).resolves.toBeUndefined();
  });

  it("lists jobs by scope with the cursor", async () => {
    const { options, calls } = setup(() => json({ items: [], nextCursor: null }));
    const api = createPanditJobsApi(options);
    await api.list({ scope: "today" });
    await api.list({ scope: "past", cursor: "c1", limit: 10 });
    expect(url(calls[0]!)).toBe("/pandit/jobs?scope=today");
    expect(url(calls[1]!)).toBe("/pandit/jobs?scope=past&cursor=c1&limit=10");
  });

  it("calls the lifecycle routes, sending the OTP only to start", async () => {
    const { options, calls } = setup();
    const api = createPanditJobsApi(options);
    await api.get("b1");
    await api.depart("b1");
    await api.arrive("b1");
    await api.start("b1", "1234");
    await api.complete("b1");
    expect(calls.map((c) => `${c.method} ${url(c)}`)).toEqual([
      "GET /pandit/jobs/b1",
      "POST /pandit/jobs/b1/depart",
      "POST /pandit/jobs/b1/arrive",
      "POST /pandit/jobs/b1/start",
      "POST /pandit/jobs/b1/complete",
    ]);
    expect(await bodyOf(calls[3]!)).toEqual({ otp: "1234" });
  });

  it("reads OTP error details", async () => {
    const invalid = new IdentityApiError({
      status: 409,
      code: "OTP_INVALID",
      message: "x",
      details: { attemptsLeft: 3 },
    });
    const locked = new IdentityApiError({
      status: 423,
      code: "OTP_LOCKED",
      message: "x",
      details: { retryAfterSeconds: 900 },
    });
    expect(attemptsLeftFromError(invalid)).toBe(3);
    expect(attemptsLeftFromError(locked)).toBeNull();
    expect(retryAfterFromError(locked)).toBe(900);
    expect(retryAfterFromError(invalid)).toBeNull();
    expect(attemptsLeftFromError(new Error("x"))).toBeNull();
  });

  it("keeps the new error codes and their details from the envelope", async () => {
    const { options } = setup(() =>
      json(
        {
          error: {
            code: "OTP_LOCKED",
            message: "locked",
            details: { retryAfterSeconds: 60 },
          },
        },
        423,
      ),
    );
    const error = await createPanditJobsApi(options)
      .start("b1", "0000")
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(IdentityApiError);
    expect((error as IdentityApiError).code).toBe("OTP_LOCKED");
    expect(retryAfterFromError(error)).toBe(60);
  });
});

describe("conversation API", () => {
  it("uses the customer routes", async () => {
    const { options, calls } = setup();
    const api = createConversationApi("customer", options);
    await api.messages("b1", { cursor: "c", limit: 30 });
    await api.send("b1", "hello", "cid-1");
    await api.callToken("b1");
    expect(calls.map((c) => `${c.method} ${url(c)}`)).toEqual([
      "GET /bookings/b1/chat/messages?cursor=c&limit=30",
      "POST /bookings/b1/chat/messages",
      "POST /bookings/b1/call/token",
    ]);
    expect(await bodyOf(calls[1]!)).toEqual({ body: "hello", clientId: "cid-1" });
  });

  it("uses the pandit routes", async () => {
    const { options, calls } = setup();
    const api = createConversationApi("pandit", options);
    await api.messages("b1");
    await api.send("b1", "hi");
    await api.callToken("b1");
    expect(calls.map((c) => url(c))).toEqual([
      "/pandit/jobs/b1/chat/messages",
      "/pandit/jobs/b1/chat/messages",
      "/pandit/jobs/b1/call/token",
    ]);
    expect(await bodyOf(calls[1]!)).toEqual({ body: "hi" });
  });
});

describe("notifications API", () => {
  it("lists, marks read, marks all read", async () => {
    const { options, calls } = setup(() => new Response(null, { status: 204 }));
    const api = createNotificationsApi(options);
    await api.list({ cursor: "c", limit: 5 }).catch(() => undefined);
    await api.markRead("n 1");
    await api.markAllRead();
    expect(calls.map((c) => `${c.method} ${url(c)}`)).toEqual([
      "GET /me/notifications?cursor=c&limit=5",
      "POST /me/notifications/n%201/read",
      "POST /me/notifications/read-all",
    ]);
  });

  it("registers and removes a push token", async () => {
    const { options, calls } = setup(() => new Response(null, { status: 204 }));
    const api = createNotificationsApi(options);
    await api.registerPushToken("t".repeat(30));
    await api.removePushToken("t".repeat(30));
    expect(calls.map((c) => `${c.method} ${url(c)}`)).toEqual([
      "POST /me/push-tokens",
      "DELETE /me/push-tokens",
    ]);
    expect(await bodyOf(calls[0]!)).toEqual({ token: "t".repeat(30), platform: "web" });
    expect(await bodyOf(calls[1]!)).toEqual({ token: "t".repeat(30) });
  });
});

describe("admin dispatch and trust API", () => {
  it("builds the dispatch routes", async () => {
    const { options, calls } = setup();
    const api = createAdminDispatchApi(options);
    await api.dispatch.queue({ cursor: "c", limit: 20 });
    await api.dispatch.get("b1");
    await api.dispatch.start("b1");
    await api.dispatch.unassign("b1", "no show");
    await api.dispatch.resetOtp("b1", " customer lost it ");
    await api.dispatch.resetOtp("b1");
    expect(calls.map((c) => `${c.method} ${url(c)}`)).toEqual([
      "GET /admin/dispatch/queue?cursor=c&limit=20",
      "GET /admin/dispatch/bookings/b1",
      "POST /admin/dispatch/bookings/b1/start",
      "POST /admin/dispatch/bookings/b1/unassign",
      "POST /admin/bookings/b1/otp/reset",
      "POST /admin/bookings/b1/otp/reset",
    ]);
    expect(await bodyOf(calls[3]!)).toEqual({ reason: "no show" });
    expect(await bodyOf(calls[4]!)).toEqual({ reason: "customer lost it" });
    expect(await bodyOf(calls[5]!)).toEqual({});
  });

  it("builds the trust routes", async () => {
    const { options, calls } = setup();
    const api = createAdminDispatchApi(options);
    await api.trust.list({ status: "open", cursor: "c" });
    await api.trust.list();
    await api.trust.get("f1");
    await api.trust.resolve("f1", { status: "dismissed", note: " fine " });
    await api.trust.resolve("f1", { status: "reviewed" });
    expect(calls.map((c) => `${c.method} ${url(c)}`)).toEqual([
      "GET /admin/trust/flags?status=open&cursor=c",
      "GET /admin/trust/flags",
      "GET /admin/trust/flags/f1",
      "POST /admin/trust/flags/f1/resolve",
      "POST /admin/trust/flags/f1/resolve",
    ]);
    expect(await bodyOf(calls[3]!)).toEqual({ status: "dismissed", note: "fine" });
    expect(await bodyOf(calls[4]!)).toEqual({ status: "reviewed" });
  });
});
