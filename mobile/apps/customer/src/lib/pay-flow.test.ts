import { ApiError } from "@tredeva/shared";
import { describe, expect, it, vi } from "vitest";
import { createIdempotencyKeys } from "./idempotency";
import { runPayment, type PayDeps } from "./pay-flow";
import { CheckoutUnavailableError, interpretFailure, openCheckout } from "./razorpay";
import type { BookingDetail, CreateBookingInput, PayOrder } from "./types";

const input: CreateBookingInput = { pujaTypeId: "p", mode: "online", scheduledFor: "2026-11-25T04:00:00Z", language: "hi" };
const booking = (over: Partial<BookingDetail> = {}): BookingDetail =>
  ({ id: "b1", status: "payment_pending", totalPaise: 100, refunds: [], quote: { totalPaise: 100 }, ...over }) as BookingDetail;
const order: PayOrder = { orderId: "o1", keyId: "rzp_live_x", amountPaise: 100, currency: "INR", bookingCode: "TP-1" };
const err = (code: string, details?: unknown) => new ApiError({ status: 409, code, message: code, details });

function deps(over: Record<string, unknown> = {}, checkout?: PayDeps["checkout"]) {
  const api = {
    create: vi.fn<(i: CreateBookingInput, k: string) => Promise<BookingDetail>>(async () => booking()),
    pay: vi.fn<(id: string, k: string) => Promise<PayOrder>>(async () => order),
    verify: vi.fn<(i: unknown) => Promise<BookingDetail>>(async () => booking({ status: "confirmed" })),
    get: vi.fn<(id: string) => Promise<BookingDetail>>(async () => booking({ status: "confirmed" })),
  };
  Object.assign(api, over);
  const d: PayDeps = {
    api: api as never,
    keys: createIdempotencyKeys(() => `k${api.create.mock.calls.length}-${api.pay.mock.calls.length}-${Math.random()}`),
    checkout: checkout ?? (async () => ({ kind: "success", payment: { razorpay_order_id: "o1", razorpay_payment_id: "pay1", razorpay_signature: "sig" } })),
    brandName: "Tredeva Puja",
  };
  return { d, api };
}

describe("runPayment", () => {
  it("creates, pays, verifies and returns paid", async () => {
    const { d, api } = deps();
    const r = await runPayment(d, input, null);
    expect(r.kind).toBe("paid");
    expect(api.create).toHaveBeenCalledWith(input, expect.any(String));
    expect(api.verify).toHaveBeenCalledWith({ bookingId: "b1", razorpayOrderId: "o1", razorpayPaymentId: "pay1", razorpaySignature: "sig" });
  });

  it("reuses the same idempotency keys on a retry of the same body", async () => {
    const { d, api } = deps();
    await runPayment(d, input, null);
    await runPayment(d, input, null);
    const [k1, k2] = api.create.mock.calls.map((c) => c[1]);
    expect(k1).toBe(k2);
  });

  it("reports a closed sheet with the failure reason and keeps the booking", async () => {
    const { d } = deps({}, async () => ({ kind: "closed", failure: "card declined" }));
    const r = await runPayment(d, input, null);
    expect(r).toMatchObject({ kind: "closed", failure: "card declined", booking: { id: "b1" } });
  });

  it("leaves a network failure on verify to the webhook (confirming), but a bad signature is an error", async () => {
    const net = deps({ verify: vi.fn(async () => { throw new ApiError({ status: 0, code: "NETWORK_ERROR", message: "x" }); }) });
    expect((await runPayment(net.d, input, null)).kind).toBe("confirming");
    const bad = deps({ verify: vi.fn(async () => { throw err("PAYMENT_SIGNATURE_INVALID"); }) });
    expect((await runPayment(bad.d, input, null)).kind).toBe("error");
  });

  it("starts a refund notice when verify answers with an unpaid booking that has refunds", async () => {
    const { d } = deps({ verify: vi.fn(async () => booking({ status: "failed", refunds: [{ id: "r", amountPaise: 100, status: "requested", createdAt: "" }] })) });
    expect((await runPayment(d, input, null)).kind).toBe("refund-started");
  });

  it("keeps the booking on QUOTE_EXPIRED and rotates only the pay key", async () => {
    const quote = { totalPaise: 250, lines: [], taxablePaise: 0, gstPaise: 0, gstBps: 0, configVersion: 1, flags: [], expiresAt: "", currency: "INR" as const };
    const { d, api } = deps({ pay: vi.fn(async () => { throw err("QUOTE_EXPIRED", { quote }); }) });
    const r = await runPayment(d, input, null);
    expect(r).toMatchObject({ kind: "quote-expired", booking: { id: "b1", totalPaise: 250 } });
    // Retrying with the returned booking must not create another.
    await runPayment(d, input, (r as { booking: BookingDetail }).booking);
    expect(api.create).toHaveBeenCalledTimes(1);
  });

  it("maps ALREADY_PAID, PAYMENTS_NOT_CONFIGURED and an already paid booking", async () => {
    const paid = deps({ pay: vi.fn(async () => { throw err("ALREADY_PAID"); }) });
    expect((await runPayment(paid.d, input, null)).kind).toBe("paid");
    const nc = deps({ pay: vi.fn(async () => { throw err("PAYMENTS_NOT_CONFIGURED"); }) });
    expect((await runPayment(nc.d, input, null)).kind).toBe("not-configured");
    const already = deps({ create: vi.fn(async () => booking({ status: "confirmed" })) });
    const r = await runPayment(already.d, input, null);
    expect(r.kind).toBe("paid");
    expect(already.api.pay).not.toHaveBeenCalled();
  });

  it("returns checkout-unavailable when the native module is missing, and an error for anything else", async () => {
    const { d } = deps({}, async () => { throw new CheckoutUnavailableError(); });
    expect((await runPayment(d, input, null)).kind).toBe("checkout-unavailable");
    const boom = deps({ create: vi.fn(async () => { throw err("SLOT_UNAVAILABLE"); }) });
    expect(await runPayment(boom.d, input, null)).toMatchObject({ kind: "error", booking: null });
  });
});

describe("razorpay adapter", () => {
  const opts = { key: "k", amount: 100, currency: "INR", order_id: "o", name: "n" };
  it("rejects with CheckoutUnavailableError when the native module cannot be loaded", async () => {
    await expect(openCheckout(opts, () => null)).rejects.toBeInstanceOf(CheckoutUnavailableError);
  });
  it("returns the payment on success", async () => {
    const payment = { razorpay_payment_id: "p", razorpay_order_id: "o", razorpay_signature: "s" };
    expect(await openCheckout(opts, () => ({ open: async () => payment }))).toEqual({ kind: "success", payment });
  });
  it("treats a dismissal as closed with no failure, and a gateway error as closed with its reason", async () => {
    expect(await openCheckout(opts, () => ({ open: async () => { throw { code: 0, description: "Payment Cancelled" }; } }))).toEqual({ kind: "closed", failure: null });
    expect(await openCheckout(opts, () => ({ open: async () => { throw { code: 3, description: "Card declined" }; } }))).toEqual({ kind: "closed", failure: "Card declined" });
    expect(interpretFailure(undefined)).toEqual({ dismissed: false, description: null });
  });
});
