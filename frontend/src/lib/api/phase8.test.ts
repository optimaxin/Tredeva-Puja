import { describe, expect, it, vi } from "vitest";
import { createAdminLibraryApi } from "./admin-library";
import { createAdminLiveApi, createLiveApi } from "./live";
import { createLibraryApi } from "./library";
import { createAdminSubscriptionsApi, createSubscriptionsApi } from "./subscriptions";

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
  const bodyOf = async (i: number) => JSON.parse(await calls[i]!.clone().text());
  return { options, calls, bodyOf };
}
const url = (r: Request) => r.url.replace("https://api.example.test/api/v1", "");

describe("library API", () => {
  it("builds the list query, dropping empty values", async () => {
    const { options, calls } = setup(() => json({ items: [], nextCursor: null }));
    const api = createLibraryApi(options);
    await api.list({ q: "om", deity: "ganesha", access: "", cursor: null, limit: 24 });
    expect(url(calls[0]!)).toBe("/library/videos?q=om&deity=ganesha&limit=24");
  });
  it("encodes slugs and uses the contract paths and verbs", async () => {
    const { options, calls, bodyOf } = setup();
    const api = createLibraryApi(options);
    await api.playback("a b");
    await api.saveProgress("a b", { positionMs: 5, durationMs: 10 });
    await api.addBookmark("a b", { positionMs: 5, label: "x" });
    await api.removeBookmark("a b", "b/1");
    await api.continueWatching();
    expect(calls.map((c) => `${c.method} ${url(c)}`)).toEqual([
      "POST /library/videos/a%20b/playback",
      "PUT /library/videos/a%20b/progress",
      "POST /library/videos/a%20b/bookmarks",
      "DELETE /library/videos/a%20b/bookmarks/b%2F1",
      "GET /library/me/continue",
    ]);
    expect(await bodyOf(1)).toEqual({ positionMs: 5, durationMs: 10 });
    expect(calls[0]!.headers.get("Authorization")).toBe("Bearer tok");
  });
});

describe("admin library API", () => {
  it("covers every admin route of the contract", async () => {
    const { options, calls, bodyOf } = setup();
    const api = createAdminLibraryApi(options);
    await api.list({ status: "ready", q: " om " });
    await api.create({} as never);
    await api.uploadUrl("v1", { contentType: "video/mp4", sizeBytes: 5 });
    await api.confirmUpload("v1");
    await api.retryTranscode("v1");
    await api.saveMarkers("v1", [
      { kind: "step", startMs: 0, titleHi: "क", titleEn: "A" },
    ]);
    await api.uploadPoster("v1", new Blob(["x"], { type: "image/png" }));
    await api.publish("v1");
    await api.unpublish("v1");
    await api.remove("v1");
    expect(calls.map((c) => `${c.method} ${url(c)}`)).toEqual([
      "GET /admin/library/videos?status=ready&q=om",
      "POST /admin/library/videos",
      "POST /admin/library/videos/v1/upload-url",
      "POST /admin/library/videos/v1/confirm-upload",
      "POST /admin/library/videos/v1/retry-transcode",
      "PUT /admin/library/videos/v1/markers",
      "POST /admin/library/videos/v1/poster",
      "POST /admin/library/videos/v1/publish",
      "POST /admin/library/videos/v1/unpublish",
      "DELETE /admin/library/videos/v1",
    ]);
    expect((await bodyOf(5)).markers).toHaveLength(1);
    expect(calls[6]!.headers.get("Content-Type")).toBe("image/png");
  });
});

describe("live API", () => {
  it("uses /bookings for the customer and /pandit/jobs for the pandit", async () => {
    const { options, calls, bodyOf } = setup();
    const c = createLiveApi("customer", options);
    const p = createLiveApi("pandit", options);
    await c.info("b1");
    await p.info("b1");
    await c.token("b1");
    await c.token("b1", true);
    await p.token("b1", true);
    await c.networkCheck("b1", { downKbps: 1, upKbps: 2, rttMs: 3 });
    await p.networkCheck("b1", { downKbps: 1, upKbps: 2, rttMs: 3 });
    await c.setRecordingConsent("b1", true);
    await p.setRecordingConsent("b1", false);
    await c.recording("b1");
    await p.recording("b1");
    expect(calls.map((x) => `${x.method} ${url(x)}`)).toEqual([
      "GET /bookings/b1/live",
      // The pandit reads the session and runs the network check through the shared /bookings paths.
      "GET /bookings/b1/live",
      "POST /bookings/b1/live/token",
      "POST /bookings/b1/live/token",
      "POST /pandit/jobs/b1/live/token",
      "POST /bookings/b1/live/network-check",
      "POST /bookings/b1/live/network-check",
      "PUT /bookings/b1/live/recording-consent",
      "PUT /pandit/jobs/b1/live/recording-consent",
      "GET /bookings/b1/live/recording",
      // The pandit never gets the recording: the call goes to the customer path regardless.
      "GET /bookings/b1/live/recording",
    ]);
    expect(await bodyOf(2)).toEqual({});
    expect(await bodyOf(3)).toEqual({ audioOnly: true });
    expect(await bodyOf(6)).toEqual({ downKbps: 1, upKbps: 2, rttMs: 3 });
    expect(await bodyOf(7)).toEqual({ consent: true });
  });
  it("admin routes", async () => {
    const { options, calls, bodyOf } = setup();
    const a = createAdminLiveApi(options);
    await a.list({ state: "live", date: "2026-12-01" });
    await a.get("b1");
    await a.deleteRecording("b1", "customer request");
    expect(calls.map((x) => `${x.method} ${url(x)}`)).toEqual([
      "GET /admin/live-sessions?state=live&date=2026-12-01",
      "GET /admin/live-sessions/b1",
      "POST /admin/live-sessions/b1/recording/delete",
    ]);
    expect(await bodyOf(2)).toEqual({ reason: "customer request" });
  });
});

describe("subscriptions API", () => {
  it("POST /subscriptions carries the required Idempotency-Key; verify posts the checkout payload", async () => {
    const { options, calls, bodyOf } = setup();
    const api = createSubscriptionsApi(options);
    await api.subscribe("premium_monthly", "key-1");
    await api.verify("s 1", {
      razorpayPaymentId: "p",
      razorpaySubscriptionId: "s",
      razorpaySignature: "g",
    });
    await api.cancel("s1");
    await api.cancel("s1", false);
    await api.me();
    await api.charges();
    expect(calls[0]!.headers.get("Idempotency-Key")).toBe("key-1");
    expect(await bodyOf(0)).toEqual({ planCode: "premium_monthly" });
    expect(`${calls[1]!.method} ${url(calls[1]!)}`).toBe(
      "POST /subscriptions/s%201/verify",
    );
    expect(await bodyOf(1)).toEqual({
      razorpayPaymentId: "p",
      razorpaySubscriptionId: "s",
      razorpaySignature: "g",
    });
    expect(await bodyOf(2)).toEqual({ atCycleEnd: true });
    expect(await bodyOf(3)).toEqual({ atCycleEnd: false });
  });
  it("plans tolerates a bare array and { items }", async () => {
    const plan = {
      code: "premium_monthly",
      period: "monthly",
      amountPaise: 9900,
      currency: "INR",
      perks: [],
    };
    expect(
      await createSubscriptionsApi(setup(() => json([plan])).options).plans(),
    ).toEqual([plan]);
    expect(
      await createSubscriptionsApi(setup(() => json({ items: [plan] })).options).plans(),
    ).toEqual([plan]);
  });
  it("admin routes include grants and plans lists", async () => {
    const { options, calls, bodyOf } = setup((r) =>
      r.url.endsWith("premium-grants") && r.method === "GET"
        ? json({ items: [{ id: "g1" }] })
        : json([]),
    );
    const a = createAdminSubscriptionsApi(options);
    expect(await a.grants()).toEqual([{ id: "g1" }]);
    expect(await a.plans()).toEqual([]);
    await a.syncPlans();
    await a.list({ status: "active" });
    await a.get("s1");
    await a.cancel("s1");
    await a.grant({ userId: "u", until: "2027-01-01T00:00:00.000Z", reason: "r" });
    await a.revokeGrant("g1");
    expect(calls.map((x) => `${x.method} ${url(x)}`)).toEqual([
      "GET /admin/premium-grants",
      "GET /admin/subscriptions/plans",
      "POST /admin/subscriptions/plans/sync",
      "GET /admin/subscriptions?status=active",
      "GET /admin/subscriptions/s1",
      "POST /admin/subscriptions/s1/cancel",
      "POST /admin/premium-grants",
      "DELETE /admin/premium-grants/g1",
    ]);
    expect(await bodyOf(6)).toMatchObject({ userId: "u", reason: "r" });
  });
});
