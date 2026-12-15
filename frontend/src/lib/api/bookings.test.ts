import { describe, expect, it, vi } from "vitest";
import { createAdminBookingsApi } from "./admin-bookings";
import {
  FAKE_PROVIDER_KEY_ID,
  createBookingsApi,
  errorCode,
  isFakeOrder,
  quoteFromDetails,
  type CreateBookingInput,
} from "./bookings";
import { IdentityApiError } from "./identity";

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
  return {
    api: createBookingsApi(options),
    admin: createAdminBookingsApi(options),
    calls,
  };
}

const body: CreateBookingInput = {
  pujaTypeId: "p1",
  mode: "offline",
  scheduledFor: "2026-12-01T03:30:00.000Z",
  addressId: "a1",
  language: "hi",
};

describe("bookings API", () => {
  it("sends the Idempotency-Key header on create and pay, and only there", async () => {
    const { api, calls } = setup();
    await api.create(body, "key-create");
    await api.pay("b 1", "key-pay");
    await api.quote(body);
    expect(calls[0]!.headers.get("Idempotency-Key")).toBe("key-create");
    expect(calls[0]!.url).toBe("https://api.example.test/api/v1/bookings");
    expect(calls[0]!.headers.get("Authorization")).toBe("Bearer tok");
    expect(calls[1]!.headers.get("Idempotency-Key")).toBe("key-pay");
    expect(calls[1]!.url).toBe("https://api.example.test/api/v1/bookings/b%201/pay");
    expect(calls[2]!.headers.get("Idempotency-Key")).toBeNull();
    expect(calls[2]!.url).toBe("https://api.example.test/api/v1/bookings/quote");
  });

  it("builds the slots, list and cancel-preview URLs from the contract", async () => {
    const { api, calls } = setup();
    await api.slots({ pujaTypeId: "p1", mode: "online", date: "2026-12-01" });
    await api.list({ status: "confirmed", cursor: "c1", limit: 20 });
    await api.list();
    await api.cancelPreview("b1");
    expect(calls[0]!.url).toBe(
      "https://api.example.test/api/v1/bookings/slots?pujaTypeId=p1&mode=online&date=2026-12-01",
    );
    expect(calls[1]!.url).toBe(
      "https://api.example.test/api/v1/bookings?status=confirmed&cursor=c1&limit=20",
    );
    expect(calls[2]!.url).toBe("https://api.example.test/api/v1/bookings");
    expect(calls[3]!.url).toBe(
      "https://api.example.test/api/v1/bookings/b1/cancel-preview",
    );
  });

  it("posts the signature triple to /payments/verify", async () => {
    const { api, calls } = setup();
    await api.verify({
      bookingId: "b1",
      razorpayOrderId: "o",
      razorpayPaymentId: "p",
      razorpaySignature: "s",
    });
    expect(calls[0]!.url).toBe("https://api.example.test/api/v1/payments/verify");
    expect(await calls[0]!.json()).toEqual({
      bookingId: "b1",
      razorpayOrderId: "o",
      razorpayPaymentId: "p",
      razorpaySignature: "s",
    });
  });

  it("fake capture sends exactly one of bookingId / orderId and reads { outcome, booking }", async () => {
    const result = { outcome: "confirmed", booking: { id: "b1" } };
    const { api, calls } = setup(() => json(result));
    expect(await api.fakeCapture({ bookingId: "b1" })).toEqual(result);
    await api.fakeCapture({ orderId: "order_fake_1" });
    expect(calls[0]!.url).toBe("https://api.example.test/api/v1/payments/fake/capture");
    expect(await calls[0]!.json()).toEqual({ bookingId: "b1" });
    expect(await calls[1]!.json()).toEqual({ orderId: "order_fake_1" });
  });

  it("reads cancel-preview as { canCancel, refundPreview } and cancel as { booking, refundPreview }", async () => {
    const refundPreview = {
      amountPaise: 150000,
      percentBps: 7500,
      rule: "after_assignment",
      capturedPaise: 200000,
      alreadyRefundedPaise: 0,
      requiresApproval: false,
      policyVersion: 2,
    };
    const { api } = setup(() => json({ canCancel: true, refundPreview }));
    const preview = await api.cancelPreview("b1");
    expect(preview.canCancel).toBe(true);
    expect(preview.refundPreview.percentBps).toBe(7500);
    const { api: api2 } = setup(() => json({ booking: { id: "b1" }, refundPreview }));
    expect((await api2.cancel("b1", "x")).refundPreview.rule).toBe("after_assignment");
  });

  it("cancels with a reason body", async () => {
    const { api, calls } = setup();
    await api.cancel("b1", "Plans changed");
    expect(calls[0]!.url).toBe("https://api.example.test/api/v1/bookings/b1/cancel");
    expect(await calls[0]!.json()).toEqual({ reason: "Plans changed" });
  });

  it("downloads the invoice as a blob with the auth header", async () => {
    const { api, calls } = setup(
      () => new Response("%PDF", { headers: { "Content-Type": "application/pdf" } }),
    );
    // The path is the booking's `invoiceUrl`, relative to the API base.
    const blob = await api.invoice("/bookings/b1/invoice");
    expect(blob.size).toBe(4);
    expect(calls[0]!.url).toBe("https://api.example.test/api/v1/bookings/b1/invoice");
    expect(calls[0]!.headers.get("Authorization")).toBe("Bearer tok");
  });

  it("reads the public refund policy from /bookings/refund-policy", async () => {
    const policy = {
      freeCancelHoursBefore: 24,
      beforeAssignmentBps: 10000,
      afterAssignmentBps: 7500,
      afterDispatchBps: 2500,
      afterStartBps: 0,
      isPlaceholder: false,
    };
    const { api, calls } = setup(() => json(policy));
    expect(await api.refundPolicy()).toEqual(policy);
    expect(calls[0]!.method).toBe("GET");
    expect(calls[0]!.url).toBe("https://api.example.test/api/v1/bookings/refund-policy");
  });

  it("turns contract error codes into IdentityApiError with the code intact", async () => {
    const { api } = setup(() =>
      json({ error: { code: "SLOT_UNAVAILABLE", message: "taken" } }, 409),
    );
    await expect(api.create(body, "k")).rejects.toMatchObject({
      status: 409,
      code: "SLOT_UNAVAILABLE",
    });
    const { api: api2 } = setup(() =>
      json({ error: { code: "PAYMENTS_NOT_CONFIGURED", message: "x" } }, 503),
    );
    await expect(api2.pay("b1", "k")).rejects.toMatchObject({
      code: "PAYMENTS_NOT_CONFIGURED",
    });
  });
});

describe("helpers", () => {
  it("recognises the fake provider by the backend's keyId (rzp_fake_dev_key)", () => {
    expect(FAKE_PROVIDER_KEY_ID).toBe("rzp_fake_dev_key");
    expect(isFakeOrder({ keyId: "rzp_fake_dev_key" })).toBe(true);
    expect(isFakeOrder({ keyId: "fake" })).toBe(false);
    expect(isFakeOrder({ keyId: "rzp_test_1" })).toBe(false);
  });

  it("reads the error code and the new quote from QUOTE_EXPIRED details", () => {
    const err = new IdentityApiError({
      status: 409,
      code: "QUOTE_EXPIRED",
      message: "x",
      details: { quote: { totalPaise: 100 } },
    });
    expect(errorCode(err)).toBe("QUOTE_EXPIRED");
    expect(errorCode(new Error("x"))).toBeUndefined();
    expect(quoteFromDetails(err.details)).toEqual({ totalPaise: 100 });
    expect(quoteFromDetails(undefined)).toBeNull();
    expect(quoteFromDetails({ quote: "nope" })).toBeNull();
  });
});

describe("admin bookings API", () => {
  it("lists with filters, skipping empty ones", async () => {
    const { admin, calls } = setup();
    await admin.bookings.list({
      status: "confirmed",
      q: " TP-1 ",
      from: "",
      to: "2026-12-31",
    });
    expect(calls[0]!.url).toBe(
      "https://api.example.test/api/v1/admin/bookings?status=confirmed&q=TP-1&to=2026-12-31",
    );
  });

  it("assigns, cancels and handles refunds on the contract routes", async () => {
    const { admin, calls } = setup();
    await admin.bookings.assign("b1", "pd1");
    await admin.bookings.cancel("b1", "no pandit");
    await admin.refunds.list({ status: "pending_approval" });
    await admin.refunds.approve("r1");
    await admin.refunds.reject("r1", "not eligible");
    expect(
      calls.map((c) => `${c.method} ${new URL(c.url).pathname}${new URL(c.url).search}`),
    ).toEqual([
      "POST /api/v1/admin/bookings/b1/assign",
      "POST /api/v1/admin/bookings/b1/cancel",
      "GET /api/v1/admin/refunds?status=pending_approval",
      "POST /api/v1/admin/refunds/r1/approve",
      "POST /api/v1/admin/refunds/r1/reject",
    ]);
    expect(await calls[0]!.json()).toEqual({ panditId: "pd1" });
    expect(await calls[4]!.json()).toEqual({ reason: "not eligible" });
  });

  it("lists refunds with a status filter and cursor, skipping empty ones", async () => {
    const { admin, calls } = setup(() => json({ items: [], nextCursor: null }));
    await admin.refunds.list();
    await admin.refunds.list({ status: "failed", cursor: "abc" });
    expect(calls.map((c) => c.url)).toEqual([
      "https://api.example.test/api/v1/admin/refunds",
      "https://api.example.test/api/v1/admin/refunds?status=failed&cursor=abc",
    ]);
  });

  it("creates a manual refund with { amountPaise, reason } and an optional idempotency key", async () => {
    const created = { id: "r9", status: "requested" };
    const { admin, calls } = setup(() => json(created, 201));
    const input = { amountPaise: 50000, reason: "Pandit was late" };
    expect(await admin.bookings.refund("b 1", input, "key-1")).toEqual(created);
    await admin.bookings.refund("b1", input);
    expect(calls[0]!.method).toBe("POST");
    expect(calls[0]!.url).toBe(
      "https://api.example.test/api/v1/admin/bookings/b%201/refund",
    );
    expect(await calls[0]!.json()).toEqual(input);
    expect(calls[0]!.headers.get("Idempotency-Key")).toBe("key-1");
    expect(calls[1]!.headers.get("Idempotency-Key")).toBeNull();
  });

  it("reads and saves versioned config with the business-confirmation flag", async () => {
    const answer = {
      active: {
        version: 3,
        isActive: true,
        isPlaceholder: true,
        note: null,
        createdAt: "x",
        data: {},
      },
      history: [
        { version: 2, isActive: false, isPlaceholder: true, note: null, createdAt: "x" },
      ],
    };
    const { admin, calls } = setup(() => json(answer));
    expect(await admin.pricing.getConfig()).toEqual(answer);
    expect(
      (await admin.pricing.saveConfig({ data: {}, confirmedByBusiness: false })).history,
    ).toHaveLength(1);
    calls.length = 0;
    await admin.pricing.getConfig();
    await admin.pricing.saveConfig({ data: { gstBps: 1800 }, confirmedByBusiness: true });
    await admin.pricing.saveRefundPolicy({
      data: {},
      note: "n",
      confirmedByBusiness: false,
    });
    expect(calls[0]!.url).toBe("https://api.example.test/api/v1/admin/pricing/config");
    expect(calls[1]!.method).toBe("PUT");
    expect(await calls[1]!.json()).toEqual({
      data: { gstBps: 1800 },
      confirmedByBusiness: true,
    });
    expect(calls[2]!.url).toBe(
      "https://api.example.test/api/v1/admin/pricing/refund-policy",
    );
  });

  it("does CRUD on city bands and festival surges", async () => {
    const { admin, calls } = setup(() => json({ items: [] }));
    await admin.pricing.cityBands.list();
    await admin.pricing.cityBands.update("c1", { active: false });
    await admin.pricing.festivalSurges.remove("s1");
    expect(calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
      "GET /api/v1/admin/pricing/city-bands",
      "PATCH /api/v1/admin/pricing/city-bands/c1",
      "DELETE /api/v1/admin/pricing/festival-surges/s1",
    ]);
  });

  it("creates a default city band with value * and no `active` (strict backend body)", async () => {
    const { admin, calls } = setup(() => json({}));
    await admin.pricing.cityBands.create({
      matchType: "default",
      matchValue: "*",
      band: "B",
      multiplierBps: 10000,
    });
    expect(await calls[0]!.json()).toEqual({
      matchType: "default",
      matchValue: "*",
      band: "B",
      multiplierBps: 10000,
    });
  });
});
