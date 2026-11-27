/**
 * Razorpay Checkout, loaded lazily (only the pay step calls `loadRazorpay`) so no third-party
 * script runs anywhere else on the site. Only the public key id from the order response is used;
 * the secret never reaches the browser.
 */
export const CHECKOUT_SRC = "https://checkout.razorpay.com/v1/checkout.js";

export interface RazorpaySuccess {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

export interface RazorpayFailure {
  error?: { code?: string; description?: string; reason?: string };
}

export interface RazorpayOptions {
  key: string;
  amount: number;
  currency: string;
  order_id: string;
  name: string;
  description?: string;
  prefill?: { name?: string; email?: string; contact?: string };
  theme?: { color?: string };
  handler: (response: RazorpaySuccess) => void;
  modal?: { ondismiss?: () => void; confirm_close?: boolean };
}

interface RazorpayInstance {
  open: () => void;
  on: (event: "payment.failed", cb: (response: RazorpayFailure) => void) => void;
}
type RazorpayConstructor = new (options: RazorpayOptions) => RazorpayInstance;

declare global {
  interface Window {
    Razorpay?: RazorpayConstructor;
  }
}

/** The Checkout script could not be loaded (offline, blocked by an extension). */
export class CheckoutLoadError extends Error {
  constructor() {
    super("Razorpay Checkout could not be loaded");
    this.name = "CheckoutLoadError";
  }
}

let loading: Promise<RazorpayConstructor> | null = null;

/** Injects the script once; resolves with the Razorpay constructor, rejects when it cannot load. */
export function loadRazorpay(doc: Document = document): Promise<RazorpayConstructor> {
  const existing = globalThis.window?.Razorpay;
  if (existing) return Promise.resolve(existing);
  if (loading) return loading;
  loading = new Promise<RazorpayConstructor>((resolve, reject) => {
    const script = doc.createElement("script");
    script.src = CHECKOUT_SRC;
    script.async = true;
    script.onload = () =>
      window.Razorpay ? resolve(window.Razorpay) : reject(new CheckoutLoadError());
    script.onerror = () => {
      script.remove();
      reject(new CheckoutLoadError());
    };
    doc.body.appendChild(script);
  }).catch((error: unknown) => {
    loading = null; // allow a retry
    throw error;
  });
  return loading;
}

export type CheckoutOutcome =
  | { kind: "success"; payment: RazorpaySuccess }
  /** The popup closed without a payment. `failure` is set when a payment attempt failed first. */
  | { kind: "closed"; failure: string | null };

/**
 * Opens Checkout and settles once: success, or the popup closing. A failed attempt does not
 * settle (Razorpay lets the customer retry inside the popup, and a later success must not be
 * lost); it is remembered and reported when the popup closes.
 */
export function openCheckout(
  Razorpay: RazorpayConstructor,
  options: Omit<RazorpayOptions, "handler" | "modal">,
): Promise<CheckoutOutcome> {
  return new Promise((resolve) => {
    let failure: string | null = null;
    const checkout = new Razorpay({
      ...options,
      handler: (payment) => resolve({ kind: "success", payment }),
      modal: { ondismiss: () => resolve({ kind: "closed", failure }) },
    });
    checkout.on("payment.failed", (response) => {
      failure = response.error?.description ?? response.error?.reason ?? "failed";
    });
    checkout.open();
  });
}
