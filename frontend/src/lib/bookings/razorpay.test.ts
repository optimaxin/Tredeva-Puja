import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHECKOUT_SRC, openCheckout } from "./razorpay";

// loadRazorpay caches its promise at module level, so each test gets a fresh copy of the module.
const fresh = async () => (await import("./razorpay")).loadRazorpay;

beforeEach(() => vi.resetModules());

afterEach(() => {
  delete (window as { Razorpay?: unknown }).Razorpay;
  document.querySelectorAll("script").forEach((s) => s.remove());
});

function stubCheckout() {
  const handlers: Record<string, (r: unknown) => void> = {};
  let options: Parameters<typeof openCheckout>[1] & {
    handler?: (r: unknown) => void;
    modal?: { ondismiss?: () => void };
  };
  const open = vi.fn();
  class Fake {
    constructor(o: typeof options) {
      options = o;
    }
    on(event: string, cb: (r: unknown) => void) {
      handlers[event] = cb;
    }
    open = open;
  }
  return {
    Fake,
    handlers,
    open,
    get options() {
      return options;
    },
  };
}

describe("loadRazorpay", () => {
  it("adds no script until it is called (lazy)", () => {
    expect(document.querySelector(`script[src="${CHECKOUT_SRC}"]`)).toBeNull();
  });

  it("injects the checkout script once and resolves when it loads", async () => {
    const loadRazorpay = await fresh();
    const first = loadRazorpay();
    const second = loadRazorpay();
    const scripts = document.querySelectorAll(`script[src="${CHECKOUT_SRC}"]`);
    expect(scripts).toHaveLength(1);
    class Stub {}
    (window as { Razorpay?: unknown }).Razorpay = Stub;
    (scripts[0] as HTMLScriptElement).onload?.(new Event("load"));
    await expect(first).resolves.toBe(Stub);
    await expect(second).resolves.toBe(Stub);
  });

  it("rejects with CheckoutLoadError when the script cannot load, and allows a retry", async () => {
    const loadRazorpay = await fresh();
    const attempt = loadRazorpay();
    const script = document.querySelector(
      `script[src="${CHECKOUT_SRC}"]`,
    ) as HTMLScriptElement;
    script.onerror?.(new Event("error"));
    const { CheckoutLoadError: Fresh } = await import("./razorpay");
    await expect(attempt).rejects.toBeInstanceOf(Fresh);
    // A later call tries again with a fresh script tag.
    void loadRazorpay().catch(() => undefined);
    expect(document.querySelectorAll(`script[src="${CHECKOUT_SRC}"]`)).toHaveLength(1);
  });
});

describe("openCheckout", () => {
  const base = { key: "k", amount: 100, currency: "INR", order_id: "o", name: "Tredeva" };

  it("opens the popup and resolves with the payment on success", async () => {
    const stub = stubCheckout();
    const promise = openCheckout(stub.Fake as never, base);
    expect(stub.open).toHaveBeenCalled();
    const payment = {
      razorpay_payment_id: "p",
      razorpay_order_id: "o",
      razorpay_signature: "s",
    };
    stub.options.handler?.(payment);
    await expect(promise).resolves.toEqual({ kind: "success", payment });
  });

  it("resolves closed when the popup is dismissed", async () => {
    const stub = stubCheckout();
    const promise = openCheckout(stub.Fake as never, base);
    stub.options.modal?.ondismiss?.();
    await expect(promise).resolves.toEqual({ kind: "closed", failure: null });
  });

  it("does not settle on a failed attempt: a later success still counts", async () => {
    const stub = stubCheckout();
    const promise = openCheckout(stub.Fake as never, base);
    stub.handlers["payment.failed"]!({ error: { description: "Card declined" } });
    const payment = {
      razorpay_payment_id: "p",
      razorpay_order_id: "o",
      razorpay_signature: "s",
    };
    stub.options.handler?.(payment);
    await expect(promise).resolves.toEqual({ kind: "success", payment });
  });

  it("reports the failure reason when the popup then closes", async () => {
    const stub = stubCheckout();
    const promise = openCheckout(stub.Fake as never, base);
    stub.handlers["payment.failed"]!({ error: { description: "Card declined" } });
    stub.options.modal?.ondismiss?.();
    await expect(promise).resolves.toEqual({ kind: "closed", failure: "Card declined" });
  });
});
