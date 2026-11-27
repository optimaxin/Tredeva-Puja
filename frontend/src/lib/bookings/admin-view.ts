import { HIDDEN_ADDRESS_LINE } from "@/lib/api/admin-bookings";
import type { BookingDetail } from "@/lib/api/bookings";

/**
 * Admin views never carry the street address: the backend replaces both lines with `[hidden]`
 * (city, state and pincode are real). Show only the real parts, never the placeholder.
 */
export function adminAddressText(address: BookingDetail["address"]): string | null {
  if (!address) return null;
  const parts = [
    address.line1,
    address.line2,
    address.city,
    `${address.state} ${address.pincode}`.trim(),
  ].filter((p): p is string => Boolean(p) && p !== HIDDEN_ADDRESS_LINE);
  return parts.length > 0 ? parts.join(", ") : null;
}

/** First segment of a UUID: enough to tell people apart in a list without a name field. */
export const shortId = (id: string): string => id.split("-")[0] ?? id;

const MONEY_HELD = new Set(["captured", "partially_refunded", "refunded"]);
const REFUND_NOT_COUNTED = new Set(["failed", "rejected"]);

/**
 * Captured and still-refundable paise for the manual-refund form, from the admin detail. A hint
 * only: the backend decides (409 REFUND_EXCEEDS_CAPTURED). Failed and rejected refunds hold no money.
 */
export function refundableSummary(
  payments: readonly { status: string; amountPaise: number }[],
  refunds: readonly { status: string; amountPaise: number }[],
): { capturedPaise: number; remainingPaise: number } {
  const sum = (rows: readonly { amountPaise: number }[]) =>
    rows.reduce((total, row) => total + row.amountPaise, 0);
  const capturedPaise = sum(payments.filter((p) => MONEY_HELD.has(p.status)));
  const taken = sum(refunds.filter((r) => !REFUND_NOT_COUNTED.has(r.status)));
  return { capturedPaise, remainingPaise: Math.max(capturedPaise - taken, 0) };
}
