/**
 * Razorpay Checkout in subscription mode and the confirmation poll (decision 12: the browser
 * callback is only a hint, state moves only on verified webhooks; so success is confirmed by
 * polling GET /subscriptions/me). Pure over injected dependencies.
 */
import { loadRazorpay } from "@/lib/bookings/razorpay";
import type {
  CheckoutPayment,
  CreatedSubscription,
  MySubscription,
  SubscriptionView,
} from "./types";

export interface SubscriptionCheckoutOptions {
  key: string;
  subscription_id: string;
  name: string;
  description?: string;
  prefill?: { name?: string; email?: string; contact?: string };
  theme?: { color?: string };
}

export type SubscriptionCheckoutOutcome =
  | { kind: "success"; payment: CheckoutPayment | null }
  | { kind: "closed"; failure: string | null };

type Ctor = new (options: Record<string, unknown>) => {
  open: () => void;
  on: (
    event: "payment.failed",
    cb: (r: { error?: { description?: string; reason?: string } }) => void,
  ) => void;
};

/**
 * Opens Checkout with `subscription_id` (no order id or amount: Razorpay takes both from the
 * subscription). Settles once, like `openCheckout`: a success, or the popup closing.
 */
export function openSubscriptionCheckout(
  Razorpay: unknown,
  options: SubscriptionCheckoutOptions,
): Promise<SubscriptionCheckoutOutcome> {
  return new Promise((resolve) => {
    let failure: string | null = null;
    const checkout = new (Razorpay as Ctor)({
      ...options,
      // The payload is a hint: it is forwarded to /verify, never trusted by the page itself.
      handler: (r: {
        razorpay_payment_id?: string;
        razorpay_subscription_id?: string;
        razorpay_signature?: string;
      }) =>
        resolve({
          kind: "success",
          payment:
            r?.razorpay_payment_id && r.razorpay_subscription_id && r.razorpay_signature
              ? {
                  razorpayPaymentId: r.razorpay_payment_id,
                  razorpaySubscriptionId: r.razorpay_subscription_id,
                  razorpaySignature: r.razorpay_signature,
                }
              : null,
        }),
      modal: { ondismiss: () => resolve({ kind: "closed", failure }) },
    });
    checkout.on("payment.failed", (r) => {
      failure = r.error?.description ?? r.error?.reason ?? "failed";
    });
    checkout.open();
  });
}

export type CheckoutOpener = (
  options: SubscriptionCheckoutOptions,
) => Promise<SubscriptionCheckoutOutcome>;

export const defaultCheckoutOpener: CheckoutOpener = async (options) =>
  openSubscriptionCheckout(await loadRazorpay(), options);

export type SubscribeResult =
  | {
      kind: "paid-hint";
      created: CreatedSubscription;
      /** The state `/verify` answered, or null when it was not called or failed (the poll decides). */
      verified: SubscriptionView | null;
    }
  | { kind: "closed"; created: CreatedSubscription; failure: string | null };

/**
 * Creates the subscription (with the attempt's Idempotency-Key; the server returns the existing
 * checkout for an unfinished one of the same plan within 24 h), opens Checkout, and on success
 * forwards the callback to `/verify` as a best-effort hint. API errors (SUBSCRIPTION_EXISTS,
 * PHONE_NOT_VERIFIED, ...) propagate.
 */
export async function startSubscription(args: {
  api: {
    subscribe: (planCode: string, idempotencyKey: string) => Promise<CreatedSubscription>;
    verify?: (id: string, payment: CheckoutPayment) => Promise<SubscriptionView>;
  };
  idempotencyKey: string;
  checkout: CheckoutOpener;
  planCode: string;
  brandName: string;
  description?: string;
  themeColor?: string;
  prefill?: SubscriptionCheckoutOptions["prefill"];
}): Promise<SubscribeResult> {
  const created = await args.api.subscribe(args.planCode, args.idempotencyKey);
  const outcome = await args.checkout({
    key: created.keyId,
    subscription_id: created.providerSubscriptionId,
    name: args.brandName,
    description: args.description,
    prefill: args.prefill,
    theme: args.themeColor ? { color: args.themeColor } : undefined,
  });
  if (outcome.kind === "closed")
    return { kind: "closed", created, failure: outcome.failure };
  let verified: SubscriptionView | null = null;
  if (outcome.payment && args.api.verify) {
    try {
      verified = await args.api.verify(created.subscriptionId, outcome.payment);
    } catch {
      // Only a hint: the webhook-driven state, polled by the page, is what counts.
    }
  }
  return { kind: "paid-hint", created, verified };
}

export const POLL_INTERVAL_MS = 3000;
export const POLL_TIMEOUT_MS = 90_000;

/**
 * Polls `me()` until the viewer has premium. A failed poll request is not fatal (the next tick
 * retries); the loop ends at the timeout with "timeout" (the webhook may simply be late).
 */
export async function pollUntilPremium(args: {
  me: () => Promise<MySubscription>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  intervalMs?: number;
  timeoutMs?: number;
  signal?: { aborted: boolean };
}): Promise<
  { kind: "premium"; me: MySubscription } | { kind: "timeout" } | { kind: "aborted" }
> {
  const sleep = args.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = args.now ?? Date.now;
  const interval = args.intervalMs ?? POLL_INTERVAL_MS;
  const deadline = now() + (args.timeoutMs ?? POLL_TIMEOUT_MS);
  for (;;) {
    if (args.signal?.aborted) return { kind: "aborted" };
    try {
      const me = await args.me();
      if (me.premium) return { kind: "premium", me };
    } catch {
      // Keep polling: a blip must not turn a paid checkout into an error screen.
    }
    if (now() + interval > deadline) return { kind: "timeout" };
    await sleep(interval);
  }
}

/** Price per month in paise for a plan (a yearly plan shows its monthly equivalent). */
export function perMonthPaise(period: string, amountPaise: number): number {
  return period === "yearly" ? Math.round(amountPaise / 12) : amountPaise;
}

/** Whole percent saved by the yearly plan against twelve monthly payments (0 when it is not cheaper). */
export function yearlySavingPercent(monthlyPaise: number, yearlyPaise: number): number {
  const full = monthlyPaise * 12;
  if (full <= 0 || yearlyPaise >= full) return 0;
  return Math.round(((full - yearlyPaise) / full) * 100);
}
