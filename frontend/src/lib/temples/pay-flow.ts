import { errorCode, FAKE_PROVIDER_KEY_ID } from "@/lib/api/bookings";
import { IdentityApiError } from "@/lib/api/identity";
import type { IdempotencyKeys } from "@/lib/bookings/idempotency";
import type {
  CheckoutOutcome,
  RazorpayOptions,
  RazorpaySuccess,
} from "@/lib/bookings/razorpay";
import type { TemplesApi } from "@/lib/api/temples";
import type { ChadawaQuote, ChadawaView, SplitOrder, TempleBookingView } from "./types";

export interface CheckoutDeps {
  /** Loads the Checkout script and opens it. Only called for a real (non-fake) order. */
  checkout: (
    options: Omit<RazorpayOptions, "handler" | "modal">,
  ) => Promise<CheckoutOutcome>;
  brandName: string;
  themeColor?: string;
}

export type SplitPayResult<T> =
  | { kind: "paid"; view: T }
  /** The popup closed without a payment; the same order can be paid again. */
  | { kind: "closed"; failure: string | null }
  /** Money may have been taken but the confirmation call did not reach us: the webhook finalises it. */
  | { kind: "confirming"; order: SplitOrder }
  /** The capture could not be applied and a refund is on its way. */
  | { kind: "refunded"; view: T }
  | { kind: "error"; error: unknown };

function prefillOf(prefill: SplitOrder["prefill"]): RazorpayOptions["prefill"] {
  if (!prefill) return undefined;
  return {
    name: prefill.name ?? undefined,
    email: prefill.email ?? undefined,
    contact: prefill.contact ?? undefined,
  };
}

export const isFakeSplitOrder = (order: Pick<SplitOrder, "keyId">): boolean =>
  order.keyId === FAKE_PROVIDER_KEY_ID;

/**
 * Take the payment for an order the API already created: the dev provider (no popup) or Razorpay
 * Checkout, then the signature check. `isDone` says whether the verified view is settled (paid /
 * confirmed); `isRefunded` whether it was refunded instead. Nothing throws; every outcome is a result.
 */
export async function takeSplitPayment<T>(
  deps: CheckoutDeps & {
    verify: (payment: RazorpaySuccess, order: SplitOrder) => Promise<T>;
    /** Dev provider: capture and read the result back. null when it cannot be read (then: confirming). */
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
    const outcome = await deps.checkout({
      key: order.keyId,
      amount: order.amountPaise,
      currency: order.currency,
      order_id: order.orderId,
      name: deps.brandName,
      description,
      prefill: prefillOf(order.prefill),
      theme: deps.themeColor ? { color: deps.themeColor } : undefined,
    });
    if (outcome.kind === "closed") return { kind: "closed", failure: outcome.failure };
    try {
      const view = await deps.verify(outcome.payment, order);
      if (deps.isRefunded(view)) return { kind: "refunded", view };
      return deps.isDone(view) ? { kind: "paid", view } : { kind: "confirming", order };
    } catch (error) {
      // A bad signature is a real failure; anything else (network) is left to the webhook.
      if (errorCode(error) === "PAYMENT_SIGNATURE_INVALID")
        return { kind: "error", error };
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

type ChadawaApi = Pick<TemplesApi, "pay" | "verify" | "fakeCapture" | "offeringsMine">;

/** Pay a chadawa quote: order (idempotent per quote), Checkout, verify. */
export async function payChadawa(
  deps: CheckoutDeps & { api: ChadawaApi; keys: IdempotencyKeys },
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

type BookingApi = Pick<
  TemplesApi,
  "payBooking" | "verifyBooking" | "fakeCapture" | "bookingMine"
>;

/** Pay a held temple-puja booking: order (idempotent per booking), Checkout, verify. */
export async function payTempleBooking(
  deps: CheckoutDeps & { api: BookingApi; keys: IdempotencyKeys },
  booking: TempleBookingView,
): Promise<SplitPayResult<TempleBookingView>> {
  let order: SplitOrder;
  try {
    order = await deps.api.payBooking(
      booking.id,
      deps.keys.keyFor(SCOPE_BOOK_PAY, booking.id),
    );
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

/** `details.quote` of a 409 QUOTE_EXPIRED from `pay`: the fresh quote the API already made, or null. */
export function quoteFromError(error: unknown): ChadawaQuote | null {
  if (!(error instanceof IdentityApiError) || error.code !== "QUOTE_EXPIRED") return null;
  const quote = (error.details as { quote?: unknown } | undefined)?.quote;
  if (!quote || typeof quote !== "object") return null;
  const q = quote as Partial<ChadawaQuote>;
  return typeof q.quoteId === "string" &&
    typeof q.offeringPaise === "number" &&
    typeof q.feePaise === "number" &&
    typeof q.totalPaise === "number" &&
    typeof q.expiresAt === "string"
    ? ({ feeGstPaise: 0, currency: "INR", ...q } as ChadawaQuote)
    : null;
}
