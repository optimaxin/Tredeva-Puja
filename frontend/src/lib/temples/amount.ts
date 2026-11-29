import { MAX_MANUAL_REFUND_PAISE, parseRupeesToPaise } from "@/lib/bookings/money";
import type { ChadawaQuote, Offering } from "./types";

export type AmountProblem = "empty" | "format" | "below" | "above";

export type AmountCheck =
  { ok: true; paise: number } | { ok: false; problem: AmountProblem };

/**
 * A custom offering amount typed in rupees ("501", "1,100", "251.50"), checked against the
 * offering's own min and max (inclusive). Integer paise out; no floating point. The API checks
 * again (422 OFFERING_AMOUNT_INVALID); this only saves a round trip and explains the limit.
 */
export function checkCustomAmount(
  text: string,
  offering: Pick<Offering, "minPaise" | "maxPaise">,
): AmountCheck {
  if (text.trim() === "") return { ok: false, problem: "empty" };
  const paise = parseRupeesToPaise(text, MAX_MANUAL_REFUND_PAISE);
  if (paise === null) return { ok: false, problem: "format" };
  if (paise < offering.minPaise) return { ok: false, problem: "below" };
  if (paise > offering.maxPaise) return { ok: false, problem: "above" };
  return { ok: true, paise };
}

/** True when the offering is a fixed amount (the customer cannot change it). */
export const isFixedOffering = (o: Pick<Offering, "amountPaise">): boolean =>
  o.amountPaise !== null;

/** The amount to send for an offering, or null while a custom amount is not valid yet. */
export function offeringAmount(offering: Offering, customText: string): number | null {
  if (offering.amountPaise !== null) return offering.amountPaise;
  const check = checkCustomAmount(customText, offering);
  return check.ok ? check.paise : null;
}

/**
 * The quote adds up: total = offering + fee, all whole non-negative paise. A quote that does not
 * is never offered for payment (the money model, decision 1, is a plain sum).
 */
export function isConsistentQuote(
  quote: Pick<ChadawaQuote, "offeringPaise" | "feePaise" | "totalPaise">,
): boolean {
  const { offeringPaise, feePaise, totalPaise } = quote;
  return (
    [offeringPaise, feePaise, totalPaise].every((n) => Number.isInteger(n) && n >= 0) &&
    offeringPaise > 0 &&
    offeringPaise + feePaise === totalPaise
  );
}
