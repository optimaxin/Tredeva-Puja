import { describe, expect, it, vi } from "vitest";
import {
  FAKE_PROVIDER_KEY_ID,
  type BookingDetail,
  type CreateBookingInput,
  type PayOrder,
  type Quote,
} from "@/lib/api/bookings";
import { IdentityApiError } from "@/lib/api/identity";
import { createIdempotencyKeys } from "./idempotency";
import { prepareOrder, runPayment, type PayDeps } from "./pay-flow";

const input: CreateBookingInput = {
  pujaTypeId: "p1",
  mode: "online",
  scheduledFor: "2026-12-01T03:30:00.000Z",
  language: "hi",
};

const booking = (status: BookingDetail["status"] = "payment_pending"): BookingDetail =>
  ({ id: "b1", code: "TP-1", status }) as BookingDetail;

const order = (over: Partial<PayOrder> = {}): PayOrder => ({
  orderId: "order_1",
  keyId: "rzp_test_abc",
  amountPaise: 249900,
  currency: "INR",
  bookingCode: "TP-1",
  prefill: { name: "Asha", email: null, contact: null },
  ...over,
});

const apiError = (code: string, status = 409, details?: unknown) =>
  new IdentityApiError({ status, code: code as never, message: code, details });

function setup() {
  let n = 0;
  const api = {
    create: vi.fn().mockResolvedValue(booking()),
    pay: vi.fn().mockResolvedValue(order()),
    verify: vi.fn().mockResolvedValue(booking("confirmed")),
    fakeCapture: vi.fn(),
    get: vi.fn().mockResolvedValue(booking("confirmed")),
  };
  const checkout = vi.fn().mockResolvedValue({
    kind: "success",
    payment: {
      razorpay_order_id: "order_1",
      razorpay_payment_id: "pay_1",
      razorpay_signature: "sig_1",
    },
  });
  const keys = createIdempotencyKeys(() => `k${++n}`);
  const deps: PayDeps = {
    api,
    keys,
    checkout,
    brandName: "Tredeva Puja",
    themeColor: "#1b1464",
  };
  return { deps, api, checkout, keys };
}

describe("runPayment: real provider", () => {
  it("creates, gets the order, opens Checkout with the order data, then verifies", async () => {
    const { deps, api, checkout } = setup();
    const result = await runPayment(deps, input, null);
    expect(result).toEqual({ kind: "paid", booking: booking("confirmed") });
    expect(api.create).toHaveBeenCalledWith(input, "k1");
    expect(api.pay).toHaveBeenCalledWith("b1", "k2");
    expect(checkout).toHaveBeenCalledWith(
      expect.objectContaining({
        key: "rzp_test_abc",
        amount: 249900,
        currency: "INR",
        order_id: "order_1",
        name: "Tredeva Puja",
        // null prefill fields are left out for Checkout
        prefill: { name: "Asha", email: undefined, contact: undefined },
      }),
    );
    expect(api.verify).toHaveBeenCalledWith({
      bookingId: "b1",
      razorpayOrderId: "order_1",
      razorpayPaymentId: "pay_1",
      razorpaySignature: "sig_1",
    });
  });

  it("a retry of the same attempt sends the same idempotency keys", async () => {
    const { deps, api, checkout } = setup();
    checkout.mockResolvedValueOnce({ kind: "closed", failure: null });
    const first = await runPayment(deps, input, null);
    expect(first).toMatchObject({ kind: "closed" });
    // The customer clicks Pay again: the booking from the first attempt is reused, the pay key is stable.
    await runPayment(deps, input, booking());
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(api.pay.mock.calls[0]![1]).toBe(api.pay.mock.calls[1]![1]);
  });

  it("two clicks before the booking is stored reuse the create key too", async () => {
    const { deps, api } = setup();
    await runPayment(deps, input, null);
    await runPayment(deps, input, null);
    expect(api.create.mock.calls[0]![1]).toBe(api.create.mock.calls[1]![1]);
  });

  it("reports a dismissed popup, with the failure reason when an attempt failed", async () => {
    const { deps, checkout, api } = setup();
    checkout.mockResolvedValueOnce({ kind: "closed", failure: "Card declined" });
    expect(await runPayment(deps, input, null)).toEqual({
      kind: "closed",
      booking: booking(),
      failure: "Card declined",
    });
    expect(api.verify).not.toHaveBeenCalled();
  });

  it("leaves it to the webhook when verify fails for a network reason", async () => {
    const { deps, api } = setup();
    api.verify.mockRejectedValueOnce(apiError("NETWORK_ERROR", 0));
    expect(await runPayment(deps, input, null)).toEqual({
      kind: "confirming",
      booking: booking(),
    });
  });

  const refunded = (status: BookingDetail["status"]) =>
    ({
      ...booking(status),
      refunds: [{ id: "r1", amountPaise: 249900, status: "requested", createdAt: "x" }],
    }) as BookingDetail;

  it.each(["payment_pending", "cancelled", "failed"] as const)(
    "verify answering 200 with a %s booking and a refund is refund-started, never paid",
    async (status) => {
      const { deps, api } = setup();
      api.verify.mockResolvedValueOnce(refunded(status));
      expect(await runPayment(deps, input, null)).toEqual({
        kind: "refund-started",
        booking: refunded(status),
      });
    },
  );

  it("verify answering 200 with an unconfirmed booking and no refund yet is confirming", async () => {
    const { deps, api } = setup();
    api.verify.mockResolvedValueOnce({ ...booking("payment_pending"), refunds: [] });
    expect(await runPayment(deps, input, null)).toMatchObject({ kind: "confirming" });
  });

  it("surfaces a bad signature as an error", async () => {
    const { deps, api } = setup();
    api.verify.mockRejectedValueOnce(apiError("PAYMENT_SIGNATURE_INVALID", 400));
    expect(await runPayment(deps, input, null)).toMatchObject({
      kind: "error",
      error: { code: "PAYMENT_SIGNATURE_INVALID" },
    });
  });

  it("treats an already-paid booking as paid without opening Checkout", async () => {
    const { deps, api, checkout } = setup();
    api.create.mockResolvedValueOnce(booking("confirmed"));
    expect(await runPayment(deps, input, null)).toMatchObject({ kind: "paid" });
    expect(api.pay).not.toHaveBeenCalled();
    expect(checkout).not.toHaveBeenCalled();
  });

  it("recovers from ALREADY_PAID by reading the booking", async () => {
    const { deps, api } = setup();
    api.pay.mockRejectedValueOnce(apiError("ALREADY_PAID"));
    expect(await runPayment(deps, input, null)).toEqual({
      kind: "paid",
      booking: booking("confirmed"),
    });
  });
});

describe("runPayment: errors", () => {
  it("shows PAYMENTS_NOT_CONFIGURED as its own state, with the booking kept", async () => {
    const { deps, api } = setup();
    api.pay.mockRejectedValueOnce(apiError("PAYMENTS_NOT_CONFIGURED", 503));
    expect(await runPayment(deps, input, null)).toEqual({
      kind: "not-configured",
      booking: booking(),
    });
  });

  it("QUOTE_EXPIRED keeps the re-priced booking and only starts a new order next time", async () => {
    const { deps, api } = setup();
    const fresh = { totalPaise: 260000 } as Quote;
    api.pay.mockRejectedValueOnce(apiError("QUOTE_EXPIRED", 409, { quote: fresh }));
    const result = await runPayment(deps, input, null);
    expect(result).toEqual({
      kind: "quote-expired",
      quote: fresh,
      booking: { ...booking(), quote: fresh, totalPaise: 260000 },
    });
    if (result.kind !== "quote-expired") throw new Error("unreachable");
    await runPayment(deps, input, result.booking);
    // The booking is reused (no second create) and the order gets a fresh pay key.
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(api.pay.mock.calls[1]![1]).not.toBe(api.pay.mock.calls[0]![1]);
  });

  it("QUOTE_EXPIRED without a quote body still reports expiry", async () => {
    const { deps, api } = setup();
    api.pay.mockRejectedValueOnce(apiError("QUOTE_EXPIRED"));
    expect(await runPayment(deps, input, null)).toEqual({
      kind: "quote-expired",
      quote: null,
      booking: booking(),
    });
  });

  it("returns other failures as errors instead of throwing", async () => {
    const { deps, api } = setup();
    api.create.mockRejectedValueOnce(apiError("SLOT_UNAVAILABLE"));
    expect(await runPayment(deps, input, null)).toMatchObject({
      kind: "error",
      error: { code: "SLOT_UNAVAILABLE" },
      booking: null,
    });
  });
});

describe("runPayment: fake provider (keyId rzp_fake_dev_key)", () => {
  const fake = () => order({ keyId: FAKE_PROVIDER_KEY_ID });

  it("captures by bookingId and trusts the returned booking: no verify call, no signature", async () => {
    const { deps, api, checkout } = setup();
    api.pay.mockResolvedValueOnce(fake());
    api.fakeCapture.mockResolvedValueOnce({
      outcome: "confirmed",
      booking: booking("confirmed"),
    });
    const result = await runPayment(deps, input, null);
    expect(checkout).not.toHaveBeenCalled();
    expect(api.fakeCapture).toHaveBeenCalledWith({ bookingId: "b1" });
    expect(api.verify).not.toHaveBeenCalled();
    expect(result).toEqual({ kind: "paid", booking: booking("confirmed") });
  });

  it("a repeated capture (already_applied) is still paid", async () => {
    const { deps, api } = setup();
    api.pay.mockResolvedValueOnce(fake());
    api.fakeCapture.mockResolvedValueOnce({
      outcome: "already_applied",
      booking: booking("confirmed"),
    });
    expect(await runPayment(deps, input, null)).toMatchObject({ kind: "paid" });
  });

  it("refund_queued (the capture could not confirm) is refund-started with the returned booking", async () => {
    const { deps, api } = setup();
    api.pay.mockResolvedValueOnce(fake());
    api.fakeCapture.mockResolvedValueOnce({
      outcome: "refund_queued",
      booking: booking("cancelled"),
    });
    expect(await runPayment(deps, input, null)).toEqual({
      kind: "refund-started",
      booking: booking("cancelled"),
    });
  });

  it('the old keyId "fake" is a real order now', async () => {
    const { deps, api, checkout } = setup();
    api.pay.mockResolvedValueOnce(order({ keyId: "fake" }));
    await runPayment(deps, input, null);
    expect(api.fakeCapture).not.toHaveBeenCalled();
    expect(checkout).toHaveBeenCalled();
  });
});

describe("prepareOrder: the order is got before the click", () => {
  it("opens Checkout at once with the prepared order, without asking the API again", async () => {
    const { deps, api, checkout } = setup();
    const ready = await prepareOrder(deps, input, null);
    expect(ready).toEqual({ booking: booking(), order: order() });
    api.create.mockClear();
    api.pay.mockClear();
    const result = await runPayment(deps, input, ready!.booking, ready!.order);
    expect(result.kind).toBe("paid");
    expect(api.create).not.toHaveBeenCalled();
    expect(api.pay).not.toHaveBeenCalled();
    expect(checkout).toHaveBeenCalledWith(
      expect.objectContaining({ order_id: "order_1", amount: 249900 }),
    );
  });

  it("keeps the booking when only the order failed, and gives up when the booking failed", async () => {
    const { deps, api } = setup();
    api.pay.mockRejectedValueOnce(apiError("QUOTE_EXPIRED"));
    expect(await prepareOrder(deps, input, null)).toEqual({
      booking: booking(),
      order: null,
    });
    api.create.mockRejectedValueOnce(apiError("SLOT_UNAVAILABLE"));
    expect(await prepareOrder(deps, input, null)).toBeNull();
  });

  it("pays an existing booking without the create input (retry after the window was closed)", async () => {
    const { deps, api } = setup();
    const result = await runPayment(deps, null, booking());
    expect(result.kind).toBe("paid");
    expect(api.create).not.toHaveBeenCalled();
  });
});
