import { describe, expect, it, vi } from "vitest";
import {
  openSubscriptionCheckout,
  perMonthPaise,
  pollUntilPremium,
  startSubscription,
  yearlySavingPercent,
} from "./checkout";
import type { MySubscription } from "./types";

const created = {
  subscriptionId: "s1",
  providerSubscriptionId: "sub_123",
  keyId: "rzp_test",
};
const NOT: MySubscription = { premium: false, source: null };
const YES: MySubscription = { premium: true, source: "subscription" };

describe("startSubscription", () => {
  const base = {
    brandName: "Trideva",
    planCode: "premium_monthly",
    idempotencyKey: "k-1",
  };
  it("creates the subscription then opens checkout with the provider subscription id", async () => {
    const checkout = vi.fn().mockResolvedValue({ kind: "success", payment: null });
    const api = { subscribe: vi.fn().mockResolvedValue(created) };
    const r = await startSubscription({ ...base, api, checkout, themeColor: "#1b1464" });
    expect(api.subscribe).toHaveBeenCalledWith("premium_monthly", "k-1");
    expect(checkout).toHaveBeenCalledWith(
      expect.objectContaining({
        key: "rzp_test",
        subscription_id: "sub_123",
        name: "Trideva",
        theme: { color: "#1b1464" },
      }),
    );
    expect(r).toEqual({ kind: "paid-hint", created, verified: null });
  });
  it("forwards the Checkout callback to /verify as a hint and survives a failing verify", async () => {
    const payment = {
      razorpayPaymentId: "pay_1",
      razorpaySubscriptionId: "sub_123",
      razorpaySignature: "sig",
    };
    const checkout = vi.fn().mockResolvedValue({ kind: "success", payment });
    const state = {
      id: "s1",
      planCode: "premium_monthly",
      status: "active",
      currentPeriodEnd: null,
    };
    const verify = vi.fn().mockResolvedValue(state);
    const api = { subscribe: vi.fn().mockResolvedValue(created), verify };
    const r = await startSubscription({ ...base, api, checkout });
    expect(verify).toHaveBeenCalledWith("s1", payment);
    expect(r).toMatchObject({ kind: "paid-hint", verified: state });
    const failing = {
      subscribe: vi.fn().mockResolvedValue(created),
      verify: vi.fn().mockRejectedValue(new Error("x")),
    };
    expect(await startSubscription({ ...base, api: failing, checkout })).toMatchObject({
      kind: "paid-hint",
      verified: null,
    });
  });
  it("reports a closed popup with the failure reason", async () => {
    const r = await startSubscription({
      ...base,
      api: { subscribe: vi.fn().mockResolvedValue(created) },
      checkout: vi.fn().mockResolvedValue({ kind: "closed", failure: "card declined" }),
    });
    expect(r).toEqual({ kind: "closed", created, failure: "card declined" });
  });
  it("lets API errors propagate and never opens checkout", async () => {
    const checkout = vi.fn();
    await expect(
      startSubscription({
        ...base,
        api: { subscribe: vi.fn().mockRejectedValue(new Error("SUBSCRIPTION_EXISTS")) },
        checkout,
      }),
    ).rejects.toThrow("SUBSCRIPTION_EXISTS");
    expect(checkout).not.toHaveBeenCalled();
  });
});

describe("openSubscriptionCheckout", () => {
  function fakeRazorpay() {
    const state: { opts?: Record<string, unknown>; failed?: (r: unknown) => void } = {};
    class R {
      constructor(opts: Record<string, unknown>) {
        state.opts = opts;
      }
      open() {}
      on(_e: string, cb: (r: unknown) => void) {
        state.failed = cb;
      }
    }
    return { R, state };
  }
  it("settles success from the handler and passes subscription_id (no order_id)", async () => {
    const { R, state } = fakeRazorpay();
    const p = openSubscriptionCheckout(R, {
      key: "k",
      subscription_id: "sub_1",
      name: "T",
    });
    (state.opts!.handler as (r: unknown) => void)({
      razorpay_payment_id: "pay_1",
      razorpay_subscription_id: "sub_1",
      razorpay_signature: "sig",
    });
    await expect(p).resolves.toEqual({
      kind: "success",
      payment: {
        razorpayPaymentId: "pay_1",
        razorpaySubscriptionId: "sub_1",
        razorpaySignature: "sig",
      },
    });
    expect(state.opts).toMatchObject({ subscription_id: "sub_1" });
    expect(state.opts).not.toHaveProperty("order_id");
  });
  it("remembers a failed attempt and reports it when the popup closes", async () => {
    const { R, state } = fakeRazorpay();
    const p = openSubscriptionCheckout(R, {
      key: "k",
      subscription_id: "sub_1",
      name: "T",
    });
    state.failed!({ error: { description: "insufficient funds" } });
    (state.opts!.modal as { ondismiss: () => void }).ondismiss();
    await expect(p).resolves.toEqual({ kind: "closed", failure: "insufficient funds" });
  });
});

describe("pollUntilPremium", () => {
  it("stops as soon as the viewer has premium", async () => {
    const me = vi
      .fn()
      .mockResolvedValueOnce(NOT)
      .mockResolvedValueOnce(NOT)
      .mockResolvedValue(YES);
    const sleep = vi.fn().mockResolvedValue(undefined);
    const r = await pollUntilPremium({ me, sleep, now: () => 0, timeoutMs: 100_000 });
    expect(r.kind).toBe("premium");
    expect(me).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });
  it("times out when the webhook never arrives", async () => {
    let t = 0;
    const r = await pollUntilPremium({
      me: vi.fn().mockResolvedValue(NOT),
      sleep: async (ms) => {
        t += ms;
      },
      now: () => t,
      intervalMs: 3000,
      timeoutMs: 10_000,
    });
    expect(r).toEqual({ kind: "timeout" });
  });
  it("survives a failed poll request and keeps going", async () => {
    const me = vi.fn().mockRejectedValueOnce(new Error("net")).mockResolvedValue(YES);
    const r = await pollUntilPremium({ me, sleep: async () => {}, now: () => 0 });
    expect(r.kind).toBe("premium");
  });
  it("can be aborted", async () => {
    const r = await pollUntilPremium({ me: vi.fn(), signal: { aborted: true } });
    expect(r).toEqual({ kind: "aborted" });
  });
});

describe("pricing helpers", () => {
  it("shows the yearly plan per month and the saving", () => {
    expect(perMonthPaise("monthly", 9900)).toBe(9900);
    expect(perMonthPaise("yearly", 79900)).toBe(6658);
    expect(yearlySavingPercent(9900, 79900)).toBe(33);
    expect(yearlySavingPercent(9900, 200_000)).toBe(0);
    expect(yearlySavingPercent(0, 100)).toBe(0);
  });
});
