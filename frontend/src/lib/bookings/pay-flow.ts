import {
  errorCode,
  isFakeOrder,
  quoteFromDetails,
  type BookingDetail,
  type BookingsApi,
  type CreateBookingInput,
  type PayOrder,
  type Quote,
  type VerifyPaymentInput,
} from "@/lib/api/bookings";
import { IdentityApiError } from "@/lib/api/identity";
import type { IdempotencyKeys } from "./idempotency";
import type { CheckoutOutcome, RazorpayOptions } from "./razorpay";

export interface PayDeps {
  api: Pick<BookingsApi, "create" | "pay" | "verify" | "fakeCapture" | "get">;
  keys: IdempotencyKeys;
  /** Loads the Checkout script and opens it. Only called for a real (non-fake) order. */
  checkout: (
    options: Omit<RazorpayOptions, "handler" | "modal">,
  ) => Promise<CheckoutOutcome>;
  brandName: string;
  themeColor?: string;
}

export type PayResult =
  | { kind: "paid"; booking: BookingDetail }
  /** The popup closed without a payment; the booking is still `payment_pending`. */
  | { kind: "closed"; booking: BookingDetail; failure: string | null }
  /** Money was taken but the early confirmation call failed: the webhook will finalise it. */
  | { kind: "confirming"; booking: BookingDetail }
  /**
   * The payment was captured but could not confirm the booking (amount mismatch, late capture,
   * duplicate, slot lost). A full refund has been started; the booking is not paid and is dropped.
   */
  | { kind: "refund-started"; booking: BookingDetail }
  | { kind: "not-configured"; booking: BookingDetail | null }
  /**
   * The price moved. The booking is kept (the API stored the new price on it), so the next attempt
   * pays the same booking; `quote` is the new one when the API sent it.
   */
  | { kind: "quote-expired"; quote: Quote | null; booking: BookingDetail | null }
  | { kind: "error"; error: unknown; booking: BookingDetail | null };

const PAID_STATUSES = new Set([
  "confirmed",
  "pandit_assigned",
  "pandit_en_route",
  "pandit_arrived",
  "in_progress",
  "completed",
  "reviewed",
]);

const isPaid = (booking: BookingDetail) => PAID_STATUSES.has(booking.status);

/** The two idempotency scopes: the booking and its order. */
export const SCOPE_CREATE = "create";
export const SCOPE_PAY = "pay";

/**
 * Dev provider: one call plays "the customer paid" and answers `{ outcome, booking }`. `refund_queued`
 * means the payment could not confirm the booking (cancelled, failed, ...): a full refund is queued.
 */
async function confirmFake(deps: PayDeps, booking: BookingDetail): Promise<PayResult> {
  const { outcome, booking: after } = await deps.api.fakeCapture({
    bookingId: booking.id,
  });
  if (outcome === "refund_queued") return { kind: "refund-started", booking: after };
  return { kind: "paid", booking: after };
}

async function verifyReal(
  deps: PayDeps,
  booking: BookingDetail,
  outcome: Extract<CheckoutOutcome, { kind: "success" }>,
): Promise<PayResult> {
  const input: VerifyPaymentInput = {
    bookingId: booking.id,
    razorpayOrderId: outcome.payment.razorpay_order_id,
    razorpayPaymentId: outcome.payment.razorpay_payment_id,
    razorpaySignature: outcome.payment.razorpay_signature,
  };
  try {
    const after = await deps.api.verify(input);
    if (isPaid(after)) return { kind: "paid", booking: after };
    // 200 with a booking that is not confirmed: the capture was refunded (or the webhook is still due).
    return (after.refunds?.length ?? 0) > 0
      ? { kind: "refund-started", booking: after }
      : { kind: "confirming", booking: after };
  } catch (error) {
    // A bad signature is a real failure; anything else (network) leaves it to the webhook.
    if (errorCode(error) === "PAYMENT_SIGNATURE_INVALID") {
      return { kind: "error", error, booking };
    }
    return { kind: "confirming", booking };
  }
}

/** The API sends null for what the customer has not given; Checkout wants the field left out. */
function prefillOf(prefill: PayOrder["prefill"]): RazorpayOptions["prefill"] {
  if (!prefill) return undefined;
  return {
    name: prefill.name ?? undefined,
    email: prefill.email ?? undefined,
    contact: prefill.contact ?? undefined,
  };
}

async function pay(
  deps: PayDeps,
  booking: BookingDetail,
  prefetched?: PayOrder | null,
): Promise<PayResult> {
  const order =
    prefetched ??
    (await deps.api.pay(booking.id, deps.keys.keyFor(SCOPE_PAY, booking.id)));
  if (isFakeOrder(order)) return confirmFake(deps, booking);
  const outcome = await deps.checkout({
    key: order.keyId,
    amount: order.amountPaise,
    currency: order.currency,
    order_id: order.orderId,
    name: deps.brandName,
    description: order.bookingCode,
    prefill: prefillOf(order.prefill),
    theme: deps.themeColor ? { color: deps.themeColor } : undefined,
  });
  if (outcome.kind === "closed") {
    return { kind: "closed", booking, failure: outcome.failure };
  }
  return verifyReal(deps, booking, outcome);
}

/**
 * One payment attempt: create the booking (or reuse `existing`), get the order, take the payment,
 * confirm it. Every error is turned into a result the UI can show; nothing throws.
 *
 * Retrying with the same `input` reuses the same idempotency keys, so a double click or a retry
 * after the popup was closed returns the same booking and the same order. QUOTE_EXPIRED (from `pay`)
 * keeps the booking, which the backend re-priced, and only starts a new order (a fresh pay key).
 */
export async function runPayment(
  deps: PayDeps,
  /** Null when paying a booking that already exists (a retry from the "payment not completed" page). */
  input: CreateBookingInput | null,
  existing: BookingDetail | null,
  prefetchedOrder?: PayOrder | null,
): Promise<PayResult> {
  let booking = existing;
  try {
    if (!booking) {
      if (!input)
        throw new Error("runPayment needs a booking or the input to create one");
      booking = await deps.api.create(input, deps.keys.keyFor(SCOPE_CREATE, input));
    }
    if (isPaid(booking)) return { kind: "paid", booking };
    return await pay(deps, booking, prefetchedOrder);
  } catch (error) {
    const code = errorCode(error);
    if (code === "QUOTE_EXPIRED") {
      deps.keys.rotate(SCOPE_PAY);
      const details = error instanceof IdentityApiError ? error.details : undefined;
      const quote = quoteFromDetails(details);
      const repriced =
        booking && quote ? { ...booking, quote, totalPaise: quote.totalPaise } : booking;
      return { kind: "quote-expired", quote, booking: repriced };
    }
    if (code === "PAYMENTS_NOT_CONFIGURED") return { kind: "not-configured", booking };
    if (code === "ALREADY_PAID" && booking) {
      try {
        return { kind: "paid", booking: await deps.api.get(booking.id) };
      } catch {
        return { kind: "confirming", booking };
      }
    }
    return { kind: "error", error, booking };
  }
}

/** A booking and its payment order, got ahead of the Pay click so Checkout can open at once. */
export interface PreparedOrder {
  booking: BookingDetail;
  /** Null when only the booking could be created ahead: the click then asks for the order itself. */
  order: PayOrder | null;
}

/**
 * The two API calls a payment starts with (create the booking, get the order), run before the click.
 * They use the same idempotency keys as `runPayment`, so a click that arrives while this is still
 * running, or after it failed, just repeats them and gets the same booking and order back.
 * Returns null when nothing could be prepared: the click then takes the normal path and reports the error.
 */
export async function prepareOrder(
  deps: PayDeps,
  input: CreateBookingInput,
  existing: BookingDetail | null,
): Promise<PreparedOrder | null> {
  let booking: BookingDetail;
  try {
    booking =
      existing ?? (await deps.api.create(input, deps.keys.keyFor(SCOPE_CREATE, input)));
  } catch {
    return null;
  }
  if (isPaid(booking)) return null;
  try {
    const order = await deps.api.pay(booking.id, deps.keys.keyFor(SCOPE_PAY, booking.id));
    return { booking, order };
  } catch {
    return { booking, order: null };
  }
}
