/**
 * Payment for the split-order flows (chadava offering, temple puja booking, subscriptions' sibling): ported from
 * frontend/src/lib/temples/pay-flow.ts. Nothing throws; every outcome is a result.
 */
import { isApiError } from "@tredeva/shared";
import type { DiscoverApi } from "./api-discover";
import type { IdempotencyKeys } from "./idempotency";
import { CheckoutUnavailableError, type CheckoutOptions, type CheckoutOutcome, type RazorpaySuccess } from "./razorpay";
import type { ChadawaQuote, ChadawaView, SplitOrder, TempleBookingView } from "./types-discover";

/** `keyId` the backend's dev FakePaymentProvider returns. */
export const FAKE_PROVIDER_KEY_ID = "rzp_fake_dev_key";

export interface CheckoutDeps {
  checkout: (options: CheckoutOptions) => Promise<CheckoutOutcome>;
  brandName: string;
  themeColor?: string;
}

export type SplitPayResult<T> =
  | { kind: "paid"; view: T }
  /** The sheet closed without a payment; the same order can be paid again. */
  | { kind: "closed"; failure: string | null }
  /** Money may have been taken but the confirmation call did not reach us: the webhook finalises it. */
  | { kind: "confirming"; order: SplitOrder }
  /** The capture could not be applied and a refund is on its way. */
  | { kind: "refunded"; view: T }
  /** The native checkout module is missing from this build. */
  | { kind: "unavailable" }
  | { kind: "error"; error: unknown };

const code = (e: unknown) => (isApiError(e) ? e.code : undefined);
export const isFakeSplitOrder = (order: Pick<SplitOrder, "keyId">): boolean => order.keyId === FAKE_PROVIDER_KEY_ID;

const prefillOf = (p: SplitOrder["prefill"]): CheckoutOptions["prefill"] =>
  p ? { name: p.name ?? undefined, email: p.email ?? undefined, contact: p.contact ?? undefined } : undefined;

/** Take the payment for an order the API already created: the dev provider (no sheet) or Razorpay, then the signature check. */
export async function takeSplitPayment<T>(
  deps: CheckoutDeps & {
    verify: (payment: RazorpaySuccess, order: SplitOrder) => Promise<T>;
    fakeConfirm: (order: SplitOrder) => Promise<T | null>;
    isDone: (view: T) => boolean;
    isRefunded: (view: T) => boolean;
  },
  order: SplitOrder,
  description: string,
): Promise<SplitPayResult<T>> {
  try {
    if (isFakeSplitOrder(order)) {
      const view = await deps.fakeConfirm(order);
      if (!view) return { kind: "confirming", order };
      if (deps.isRefunded(view)) return { kind: "refunded", view };
      return deps.isDone(view) ? { kind: "paid", view } : { kind: "confirming", order };
    }
    let outcome: CheckoutOutcome;
    try {
      outcome = await deps.checkout({
        key: order.keyId,
        amount: order.amountPaise,
        currency: order.currency,
        order_id: order.orderId,
        name: deps.brandName,
        description,
        prefill: prefillOf(order.prefill),
        theme: deps.themeColor ? { color: deps.themeColor } : undefined,
      });
    } catch (e) {
      if (e instanceof CheckoutUnavailableError) return { kind: "unavailable" };
      throw e;
    }
    if (outcome.kind === "closed") return { kind: "closed", failure: outcome.failure };
    try {
      const view = await deps.verify(outcome.payment, order);
      if (deps.isRefunded(view)) return { kind: "refunded", view };
      return deps.isDone(view) ? { kind: "paid", view } : { kind: "confirming", order };
    } catch (error) {
      // A bad signature is a real failure; anything else (network) is left to the webhook.
      if (code(error) === "PAYMENT_SIGNATURE_INVALID") return { kind: "error", error };
      return { kind: "confirming", order };
    }
  } catch (error) {
    return { kind: "error", error };
  }
}

export const SCOPE_QUOTE = "chadawa-quote";
export const SCOPE_PAY = "chadawa-pay";
export const SCOPE_BOOK = "temple-book";
export const SCOPE_BOOK_PAY = "temple-book-pay";

type Temples = DiscoverApi["temples"];

/** Pay a chadawa quote: order (idempotent per quote), Checkout, verify. */
export async function payChadawa(
  deps: CheckoutDeps & { api: Pick<Temples, "pay" | "verify" | "fakeCapture" | "offeringsMine">; keys: IdempotencyKeys },
  quote: ChadawaQuote,
  description: string,
): Promise<SplitPayResult<ChadawaView> & { order?: SplitOrder }> {
  let order: SplitOrder;
  try {
    order = await deps.api.pay(quote.quoteId, deps.keys.keyFor(SCOPE_PAY, quote.quoteId));
  } catch (error) {
    return { kind: "error", error };
  }
  const result = await takeSplitPayment<ChadawaView>(
    {
      ...deps,
      verify: (payment) =>
        deps.api.verify({
          quoteId: quote.quoteId,
          razorpayOrderId: payment.razorpay_order_id,
          razorpayPaymentId: payment.razorpay_payment_id,
          razorpaySignature: payment.razorpay_signature,
        }),
      fakeConfirm: async (o) => {
        await deps.api.fakeCapture(o.orderId);
        const page = await deps.api.offeringsMine();
        return page.items.find((i) => i.reference === o.reference) ?? null;
      },
      isDone: (v) => v.status === "paid",
      isRefunded: (v) => v.status === "refunded",
    },
    order,
    description || order.reference,
  );
  return { ...result, order };
}

/** Pay a held temple-puja booking: order (idempotent per booking), Checkout, verify. */
export async function payTempleBooking(
  deps: CheckoutDeps & { api: Pick<Temples, "payBooking" | "verifyBooking" | "fakeCapture" | "bookingMine">; keys: IdempotencyKeys },
  booking: TempleBookingView,
): Promise<SplitPayResult<TempleBookingView>> {
  let order: SplitOrder;
  try {
    order = await deps.api.payBooking(booking.id, deps.keys.keyFor(SCOPE_BOOK_PAY, booking.id));
  } catch (error) {
    return { kind: "error", error };
  }
  return takeSplitPayment<TempleBookingView>(
    {
      ...deps,
      verify: (payment) =>
        deps.api.verifyBooking({
          bookingId: booking.id,
          razorpayOrderId: payment.razorpay_order_id,
          razorpayPaymentId: payment.razorpay_payment_id,
          razorpaySignature: payment.razorpay_signature,
        }),
      fakeConfirm: async (o) => {
        await deps.api.fakeCapture(o.orderId);
        return deps.api.bookingMine(booking.id);
      },
      isDone: (v) => v.status === "confirmed",
      isRefunded: (v) => v.status === "refunded",
    },
    order,
    order.reference || booking.reference,
  );
}
