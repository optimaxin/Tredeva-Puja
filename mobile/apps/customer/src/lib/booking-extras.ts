/** Booking-flow rules the web has beyond the basic stepper: family member pick, quote checks, slot errors, refund policy. */
import { isApiError } from "@tredeva/shared";
import type { BookingDraft } from "./booking-draft";
import type { Quote } from "./types";
import type { FamilyMember } from "./types-discover";

/** How many IST days ahead the slot picker offers (web step-slot DAYS_AHEAD). */
export const SLOT_DAYS_AHEAD = 14;

/** Choosing a family member fills the sankalp name and gotra (both stay editable); "someone else" only clears the link. */
export function applyFamilyMember(draft: BookingDraft, member: FamilyMember | null): Partial<BookingDraft> {
  return member
    ? { familyMemberId: member.id, sankalpName: member.name, gotra: member.gotra ?? draft.gotra }
    : { familyMemberId: null };
}

/** Contract invariant: the total is the sum of the lines. Used to flag a corrupt quote (nothing is offered for payment). */
export const quoteAddsUp = (quote: Quote): boolean => quote.lines.reduce((sum, l) => sum + l.amountPaise, 0) === quote.totalPaise;

/** Same priced slot as before? Used to tell the customer when a re-quote changed the price. */
export const priceChanged = (before: Quote | null, after: Quote): boolean => before !== null && before.totalPaise !== after.totalPaise;

/** Slot-related errors send the customer back to pick another time. */
export const SLOT_ERROR_CODES = new Set(["SLOT_UNAVAILABLE", "LEAD_TIME_TOO_SHORT", "ADDRESS_NOT_SERVICEABLE"]);
export const isSlotError = (error: unknown): boolean => isApiError(error) && SLOT_ERROR_CODES.has(error.code);
export const isNotBookable = (error: unknown): boolean => isApiError(error) && error.code === "PUJA_NOT_BOOKABLE";

/** Quote flags the web has copy for; unknown flags are not shown. */
export const KNOWN_QUOTE_FLAGS = ["city_band_default"] as const;
export const knownFlags = (flags: readonly string[]): (typeof KNOWN_QUOTE_FLAGS)[number][] =>
  flags.filter((f): f is (typeof KNOWN_QUOTE_FLAGS)[number] => (KNOWN_QUOTE_FLAGS as readonly string[]).includes(f));

/** GET /bookings/refund-policy (public). Percentages are basis points. */
export interface RefundPolicy {
  freeCancelHoursBefore: number;
  beforeAssignmentBps: number;
  afterAssignmentBps: number;
  afterDispatchBps: number;
  afterStartBps: number;
  /** True until the business confirms the numbers: do not show them as final. */
  isPlaceholder: boolean;
}
/** Only a confirmed policy is shown with numbers; a placeholder (or none) keeps the summary numberless. */
export const confirmedPolicy = (p: RefundPolicy | null | undefined): RefundPolicy | null => (p && p.isPlaceholder === false ? p : null);

/** Slot-picker labels for a single-mode puja: the mode is preselected. */
export function initialMode<T extends { mode: "offline" | "online" }>(modes: readonly T[]): "offline" | "online" | null {
  return modes.length === 1 ? modes[0]!.mode : null;
}
