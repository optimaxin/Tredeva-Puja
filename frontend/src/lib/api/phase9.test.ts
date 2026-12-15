import { describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "./identity";
import { createAdminPayoutsApi, createPanditEarningsApi } from "./payouts";
import { createAdminReviewsApi, createReviewsApi } from "./reviews";
import { createAdminRewardsApi, createRewardsApi } from "./rewards";
import {
  createAdminSamagriApi,
  createPanditKitsApi,
  createVerifyApi,
  parseKitPayload,
} from "./samagri";
import { createPanditPenaltiesApi, createTrustOpsApi } from "./trust-ops";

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
const line = (r: Request) =>
  `${r.method} ${r.url.replace("https://api.example.test/api/v1", "")}`;

describe("reviews API", () => {
  it("covers the customer and admin routes", async () => {
    const { options, calls, bodyOf } = setup(() => json({ items: [], nextCursor: null }));
    const api = createReviewsApi(options);
    const admin = createAdminReviewsApi(options);
    await api.tags();
    await api.create("b 1", { rating: 5, tags: ["punctual"] });
    await api.get("b 1");
    await admin.list({ rating: 4, status: "hidden", panditId: "p1" });
    await admin.hide("r1", "abuse");
    await admin.restore("r1");
    await admin.saveConfig(50);
    await admin.saveScript({ textEn: "a", textHi: "b" });
    await admin.calls({ status: "pending", overdue: true, assignee: "me" });
    await admin.calls({});
    await admin.claim("c1");
    await admin.outcome("c1", { reached: false });
    expect(calls.map(line)).toEqual([
      "GET /reviews/tags",
      "POST /bookings/b%201/review",
      "GET /bookings/b%201/review",
      "GET /admin/reviews?rating=4&status=hidden&panditId=p1",
      "POST /admin/reviews/r1/hide",
      "POST /admin/reviews/r1/restore",
      "PUT /admin/reviews/config",
      "PUT /admin/review-script",
      "GET /admin/review-calls?status=pending&overdue=true&assignee=me",
      "GET /admin/review-calls",
      "POST /admin/review-calls/c1/claim",
      "POST /admin/review-calls/c1/outcome",
    ]);
    expect(await bodyOf(1)).toEqual({ rating: 5, tags: ["punctual"] });
    expect(await bodyOf(4)).toEqual({ reason: "abuse" });
    expect(await bodyOf(6)).toEqual({ creditPoints: 50 });
  });
});

describe("payouts API", () => {
  it("covers the pandit and admin routes", async () => {
    const { options, calls, bodyOf } = setup(() => json({ items: [] }));
    const pandit = createPanditEarningsApi(options);
    const admin = createAdminPayoutsApi(options);
    await pandit.earnings({ cursor: "c" });
    await pandit.payouts();
    await admin.saveConfig({ panditShareBps: 7000, holdHours: 24, minPayoutPaise: 5000 });
    await admin.buildBatch();
    await admin.approve("b1");
    await admin.cancel("b1", " mistake ");
    await admin.cancel("b1");
    await admin.retry("p1");
    await admin.waive("d1", "goodwill");
    await admin.ledger({ account: "pandit_payable:x" });
    await admin.earnings({ status: "held", kind: "bonus" });
    expect(calls.map(line)).toEqual([
      "GET /pandit/earnings?cursor=c",
      "GET /pandit/earnings/payouts",
      "PUT /admin/payouts/config",
      "POST /admin/payouts/batches",
      "POST /admin/payouts/batches/b1/approve",
      "POST /admin/payouts/batches/b1/cancel",
      "POST /admin/payouts/batches/b1/cancel",
      "POST /admin/payouts/payouts/p1/retry",
      "POST /admin/payouts/deductions/d1/waive",
      "GET /admin/payouts/ledger?account=pandit_payable%3Ax",
      "GET /admin/payouts/earnings?status=held&kind=bonus",
    ]);
    expect(await bodyOf(5)).toEqual({ reason: "mistake" });
    expect(await bodyOf(6)).toEqual({});
  });
});

describe("trust ops API", () => {
  it("covers rules, shops and penalties", async () => {
    const { options, calls, bodyOf } = setup();
    const api = createTrustOpsApi(options);
    await api.runAnomalies();
    await api.shops({ status: "assigned" });
    await api.shopOutcome("s1", { outcome: "fail", notes: "n" });
    await api.penalties({ status: "proposed" });
    await api.decide("p1", { decision: "approve" });
    await api.propose("f1", "reason");
    await createPanditPenaltiesApi(options).list();
    expect(calls.map(line)).toEqual([
      "POST /admin/trust/anomalies/run",
      "GET /admin/trust/mystery-shops?status=assigned",
      "POST /admin/trust/mystery-shops/s1/outcome",
      "GET /admin/trust/penalties?status=proposed",
      "POST /admin/trust/penalties/p1/decide",
      "POST /admin/trust/flags/f1/penalty",
      "GET /pandit/penalties",
    ]);
    expect(await bodyOf(5)).toEqual({ reason: "reason" });
  });
});

describe("rewards API", () => {
  it("sends the Idempotency-Key on an adjustment and normalises the referral code", async () => {
    const { options, calls, bodyOf } = setup();
    const api = createRewardsApi(options);
    const admin = createAdminRewardsApi(options);
    await api.loyalty();
    await api.applyReferral(" abcd2345 ");
    await api.panditRewards();
    await admin.adjust({ userId: "u1", points: -5, reason: "fix" }, "key-1");
    await admin.updateTier("t1", { bonusPaise: 0 });
    await admin.saveConfig({ paisePerPoint: 1000, referralPoints: 200 });
    expect(calls.map(line)).toEqual([
      "GET /me/loyalty",
      "POST /me/referral/apply",
      "GET /pandit/rewards",
      "POST /admin/rewards/loyalty/adjust",
      "PATCH /admin/rewards/tiers/t1",
      "POST /admin/rewards/config",
    ]);
    expect(await bodyOf(1)).toEqual({ code: "abcd2345" });
    expect(calls[3]!.headers.get("Idempotency-Key")).toBe("key-1");
  });
});

describe("samagri API", () => {
  const sig = "A".repeat(86);
  it("parses the QR payload strictly", () => {
    expect(parseKitPayload(` TK1.ABCDEFGHJKMN.${sig} `)).toEqual({
      code: "ABCDEFGHJKMN",
      signature: sig,
    });
    expect(parseKitPayload(`TK1.ABCDEFGHJKMI.${sig}`)).toBeNull(); // I is not in the alphabet
    expect(parseKitPayload(`TK2.ABCDEFGHJKMN.${sig}`)).toBeNull();
    expect(parseKitPayload("TK1.ABCDEFGHJKMN.short")).toBeNull();
  });

  it("treats a 404 on the public verify as 'not valid', not as an error", async () => {
    const { options } = setup(() =>
      json({ error: { code: "KIT_INVALID", message: "Invalid" } }, 404),
    );
    expect(await createVerifyApi(options).verify("ABCDEFGHJKMN")).toEqual({
      valid: false,
    });
    const bad = setup(() => json({ error: { code: "SERVER_ERROR", message: "x" } }, 500));
    await expect(
      createVerifyApi(bad.options).verify("ABCDEFGHJKMN"),
    ).rejects.toBeInstanceOf(IdentityApiError);
  });

  it("covers the admin and scan routes", async () => {
    const { options, calls, bodyOf } = setup(() => json({ items: [], nextCursor: null }));
    const admin = createAdminSamagriApi(options);
    await createVerifyApi(options).verify("ABC");
    await createPanditKitsApi(options).scan({ payload: "p", bookingId: "b1" });
    await admin.kits({ status: "active" });
    await admin.linkPuja("pt1", null);
    await admin.pickupPoints({ active: true });
    await admin.stock({ kitId: "k1" });
    await admin.receive({ kitId: "k1", pickupPointId: "pp1", quantity: 3 });
    await admin.issue({ kitId: "k1", pickupPointId: "pp1", count: 2 });
    await admin.label("u1");
    await admin.voidUnit("u1", "damaged");
    expect(calls.map(line)).toEqual([
      "GET /verify/ABC",
      "POST /pandit/kits/scan",
      "GET /admin/samagri/kits?status=active",
      "PUT /admin/samagri/puja-types/pt1/kit",
      "GET /admin/samagri/pickup-points?active=true",
      "GET /admin/samagri/stock?kitId=k1",
      "POST /admin/samagri/stock/receive",
      "POST /admin/samagri/units",
      "GET /admin/samagri/units/u1/label",
      "POST /admin/samagri/units/u1/void",
    ]);
    expect(await bodyOf(3)).toEqual({ kitId: null });
  });
});
