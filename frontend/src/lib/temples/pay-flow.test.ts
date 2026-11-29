import { describe, expect, it, vi } from "vitest";
import { FAKE_PROVIDER_KEY_ID } from "@/lib/api/bookings";
import { IdentityApiError } from "@/lib/api/identity";
import { createIdempotencyKeys } from "@/lib/bookings/idempotency";
import { payChadawa, payTempleBooking } from "./pay-flow";
import type { ChadawaQuote, ChadawaView, SplitOrder, TempleBookingView } from "./types";

const quote: ChadawaQuote = {
  quoteId: "q1",
  offeringPaise: 50_100,
  feePaise: 2_500,
  feeGstPaise: 381,
  totalPaise: 52_600,
  currency: "INR",
  expiresAt: "2099-01-01T00:00:00.000Z",
};
const order = (over: Partial<SplitOrder> = {}): SplitOrder => ({
  orderId: "order_1",
  keyId: "rzp_test_abc",
  amountPaise: 52_600,
  currency: "INR",
  reference: "TC-ABC123",
  prefill: { name: "Asha", email: null, contact: null },
  ...over,
});
const view = (status: ChadawaView["status"] = "paid") =>
  ({ id: "c1", reference: "TC-ABC123", status }) as ChadawaView;
const apiError = (code: string) =>
  new IdentityApiError({ status: 409, code: code as never, message: code });

function chadawaSetup() {
  const api = {
    pay: vi.fn().mockResolvedValue(order()),
    verify: vi.fn().mockResolvedValue(view()),
    fakeCapture: vi.fn().mockResolvedValue({}),
    offeringsMine: vi.fn().mockResolvedValue({ items: [view()], nextCursor: null }),
  };
  const checkout = vi.fn().mockResolvedValue({
    kind: "success",
    payment: {
      razorpay_order_id: "order_1",
      razorpay_payment_id: "pay_1",
      razorpay_signature: "sig_1",
    },
  });
  const keys = createIdempotencyKeys(() => "key-1");
  return {
    api,
    checkout,
    keys,
    deps: { api, checkout, keys, brandName: "Brand", themeColor: "#123" },
  };
}

describe("payChadawa", () => {
  it("creates the order with an idempotency key, opens Checkout with the order amount, verifies the signature", async () => {
    const { api, checkout, keys, deps } = chadawaSetup();
    const result = await payChadawa(deps, quote, "Brand");
    expect(result.kind).toBe("paid");
    expect(api.pay).toHaveBeenCalledWith("q1", "key-1");
    expect(checkout).toHaveBeenCalledWith(
      expect.objectContaining({
        key: "rzp_test_abc",
        amount: 52_600,
        order_id: "order_1",
        currency: "INR",
      }),
    );
    expect(api.verify).toHaveBeenCalledWith({
      quoteId: "q1",
      razorpayOrderId: "order_1",
      razorpayPaymentId: "pay_1",
      razorpaySignature: "sig_1",
    });
    // A retry of the same quote reuses the same key.
    await payChadawa(deps, quote, "Brand");
    expect(api.pay).toHaveBeenLastCalledWith("q1", keys.keyFor("chadawa-pay", "q1"));
  });

  it("reports a closed popup without verifying", async () => {
    const { api, checkout, deps } = chadawaSetup();
    checkout.mockResolvedValue({ kind: "closed", failure: "card declined" });
    expect(await payChadawa(deps, quote, "")).toMatchObject({
      kind: "closed",
      failure: "card declined",
    });
    expect(api.verify).not.toHaveBeenCalled();
  });

  it("leaves a network failure after payment to the webhook ('confirming'), but a bad signature is an error", async () => {
    const { api, deps } = chadawaSetup();
    api.verify.mockRejectedValueOnce(
      new IdentityApiError({ status: 0, code: "NETWORK_ERROR", message: "x" }),
    );
    expect(await payChadawa(deps, quote, "")).toMatchObject({ kind: "confirming" });
    api.verify.mockRejectedValueOnce(apiError("PAYMENT_SIGNATURE_INVALID"));
    expect(await payChadawa(deps, quote, "")).toMatchObject({ kind: "error" });
  });

  it("does not call it paid unless the verified offering is paid; a refunded one is reported as refunded", async () => {
    const { api, deps } = chadawaSetup();
    api.verify.mockResolvedValueOnce(view("created"));
    expect(await payChadawa(deps, quote, "")).toMatchObject({ kind: "confirming" });
    api.verify.mockResolvedValueOnce(view("refunded"));
    expect(await payChadawa(deps, quote, "")).toMatchObject({ kind: "refunded" });
  });

  it("turns an order error into a result (QUOTE_EXPIRED, TEMPLE_NOT_BOOKABLE) and never opens Checkout", async () => {
    const { api, checkout, deps } = chadawaSetup();
    api.pay.mockRejectedValueOnce(apiError("QUOTE_EXPIRED"));
    const result = await payChadawa(deps, quote, "");
    expect(result.kind).toBe("error");
    expect(checkout).not.toHaveBeenCalled();
  });

  it("the dev provider skips Checkout, captures and reads the offering back by reference", async () => {
    const { api, checkout, deps } = chadawaSetup();
    api.pay.mockResolvedValue(order({ keyId: FAKE_PROVIDER_KEY_ID }));
    const result = await payChadawa(deps, quote, "");
    expect(result.kind).toBe("paid");
    expect(checkout).not.toHaveBeenCalled();
    expect(api.fakeCapture).toHaveBeenCalledWith("order_1");
  });
});

describe("payTempleBooking", () => {
  const booking = { id: "tb1", reference: "TB-1", status: "held" } as TempleBookingView;
  it("pays a held booking and verifies it", async () => {
    const api = {
      payBooking: vi.fn().mockResolvedValue(order({ reference: "TB-1" })),
      verifyBooking: vi.fn().mockResolvedValue({ ...booking, status: "confirmed" }),
      fakeCapture: vi.fn(),
      bookingMine: vi.fn(),
    };
    const checkout = vi.fn().mockResolvedValue({
      kind: "success",
      payment: {
        razorpay_order_id: "order_1",
        razorpay_payment_id: "pay_1",
        razorpay_signature: "sig_1",
      },
    });
    const result = await payTempleBooking(
      { api, checkout, keys: createIdempotencyKeys(() => "k"), brandName: "B" },
      booking,
    );
    expect(result).toMatchObject({ kind: "paid" });
    expect(api.payBooking).toHaveBeenCalledWith("tb1", "k");
    expect(api.verifyBooking).toHaveBeenCalledWith({
      bookingId: "tb1",
      razorpayOrderId: "order_1",
      razorpayPaymentId: "pay_1",
      razorpaySignature: "sig_1",
    });
  });
});
