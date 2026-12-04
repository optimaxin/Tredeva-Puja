import { isApiError } from "@tredeva/shared";
import type { CustomerApi } from "./api";
import type { IdempotencyKeys } from "./idempotency";
import type { CheckoutOptions, CheckoutOutcome } from "./razorpay";
import { CheckoutUnavailableError } from "./razorpay";
import { isPaidStatus } from "./status";
import type { BookingDetail, CreateBookingInput, PayOrder, Quote, VerifyPaymentInput } from "./types";

export interface PayDeps {
  api: Pick<CustomerApi["bookings"], "create" | "pay" | "verify" | "get">;
  keys: IdempotencyKeys;
  checkout: (options: CheckoutOptions) => Promise<CheckoutOutcome>;
  brandName: string;
  themeColor?: string;
}

export type PayResult =
  | { kind: "paid"; booking: BookingDetail }
  | { kind: "closed"; booking: BookingDetail; failure: string | null }
  /** Money taken but the early confirm failed: the webhook finalises it. */
  | { kind: "confirming"; booking: BookingDetail }
  /** Captured but could not confirm the booking: a full refund was started. */
  | { kind: "refund-started"; booking: BookingDetail }
  | { kind: "not-configured"; booking: BookingDetail | null }
  | { kind: "quote-expired"; quote: Quote | null; booking: BookingDetail | null }
  /** The native checkout module is missing from this build (Expo Go / no dev build). */
  | { kind: "checkout-unavailable"; booking: BookingDetail | null }
  | { kind: "error"; error: unknown; booking: BookingDetail | null };

export const SCOPE_CREATE = "create";
export const SCOPE_PAY = "pay";

const code = (e: unknown) => (isApiError(e) ? e.code : undefined);

export function quoteFromDetails(details: unknown): Quote | null {
  if (!details || typeof details !== "object") return null;
  const quote = (details as { quote?: unknown }).quote;
  return quote && typeof quote === "object" && "totalPaise" in quote ? (quote as Quote) : null;
}

const prefillOf = (p: PayOrder["prefill"]): CheckoutOptions["prefill"] =>
  p ? { name: p.name ?? undefined, email: p.email ?? undefined, contact: p.contact ?? undefined } : undefined;

async function verifyReal(
  deps: PayDeps,
  booking: BookingDetail,
  payment: Extract<CheckoutOutcome, { kind: "success" }>["payment"],
): Promise<PayResult> {
  const input: VerifyPaymentInput = {
    bookingId: booking.id,
    razorpayOrderId: payment.razorpay_order_id,
    razorpayPaymentId: payment.razorpay_payment_id,
    razorpaySignature: payment.razorpay_signature,
  };
  try {
    const after = await deps.api.verify(input);
    if (isPaidStatus(after.status)) return { kind: "paid", booking: after };
    return (after.refunds?.length ?? 0) > 0 ? { kind: "refund-started", booking: after } : { kind: "confirming", booking: after };
  } catch (error) {
    if (code(error) === "PAYMENT_SIGNATURE_INVALID") return { kind: "error", error, booking };
    return { kind: "confirming", booking };
  }
}

async function pay(deps: PayDeps, booking: BookingDetail): Promise<PayResult> {
  const order = await deps.api.pay(booking.id, deps.keys.keyFor(SCOPE_PAY, booking.id));
  let outcome: CheckoutOutcome;
  try {
    outcome = await deps.checkout({
      key: order.keyId,
      amount: order.amountPaise,
      currency: order.currency,
      order_id: order.orderId,
      name: deps.brandName,
      description: order.bookingCode,
      prefill: prefillOf(order.prefill),
      theme: deps.themeColor ? { color: deps.themeColor } : undefined,
    });
  } catch (e) {
    if (e instanceof CheckoutUnavailableError) return { kind: "checkout-unavailable", booking };
    throw e;
  }
  if (outcome.kind === "closed") return { kind: "closed", booking, failure: outcome.failure };
  return verifyReal(deps, booking, outcome.payment);
}

/**
 * One payment attempt: create the booking (or reuse `existing`), get the order, take the payment, confirm it. Every
 * error becomes a result the UI can show; nothing throws. Retrying with the same `input` reuses the same idempotency
 * keys. QUOTE_EXPIRED keeps the (re-priced) booking and rotates only the pay key.
 */
export async function runPayment(deps: PayDeps, input: CreateBookingInput, existing: BookingDetail | null): Promise<PayResult> {
  let booking = existing;
  try {
    booking ??= await deps.api.create(input, deps.keys.keyFor(SCOPE_CREATE, input));
    if (isPaidStatus(booking.status)) return { kind: "paid", booking };
    return await pay(deps, booking);
  } catch (error) {
    const c = code(error);
    if (c === "QUOTE_EXPIRED") {
      deps.keys.rotate(SCOPE_PAY);
      const quote = quoteFromDetails(isApiError(error) ? error.details : undefined);
      const repriced = booking && quote ? { ...booking, quote, totalPaise: quote.totalPaise } : booking;
      return { kind: "quote-expired", quote, booking: repriced };
    }
    if (c === "PAYMENTS_NOT_CONFIGURED") return { kind: "not-configured", booking };
    if (c === "ALREADY_PAID" && booking) {
      try {
        return { kind: "paid", booking: await deps.api.get(booking.id) };
      } catch {
        return { kind: "confirming", booking };
      }
    }
    return { kind: "error", error, booking };
  }
}
