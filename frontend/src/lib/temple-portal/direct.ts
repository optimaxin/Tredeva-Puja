/**
 * Bodies of the decisions the temple takes directly (contract decision 6). Pure: the forms hold
 * strings (rupees, IST wall-clock times), these return the request body or a problem key.
 */
import { istLocalToIso } from "@/lib/temples/admin-form";
import { DESCRIPTION_MAX, NAME_MAX, parseCapacity } from "./requests";
import type { OfferingPatch, SlotCreateBody, SlotPatch } from "./types";

// --- offering text ------------------------------------------------------------------------

export interface OfferingTextDraft {
  name: string;
  nameHi: string;
  description: string;
  descriptionHi: string;
}

export type OfferingTextProblem = "name" | "long";

/** Only the fields that changed are sent. An unchanged form is "nothing". */
export function buildOfferingTextPatch(
  initial: OfferingTextDraft,
  d: OfferingTextDraft,
):
  | { ok: true; patch: OfferingPatch }
  | { ok: false; problem: OfferingTextProblem | "nothing" } {
  const name = d.name.trim();
  if (name.length < 2 || name.length > NAME_MAX) return { ok: false, problem: "name" };
  if (
    d.nameHi.trim().length > NAME_MAX ||
    d.description.trim().length > DESCRIPTION_MAX ||
    d.descriptionHi.trim().length > DESCRIPTION_MAX
  )
    return { ok: false, problem: "long" };
  const patch: OfferingPatch = {};
  if (name !== initial.name.trim()) patch.name = name;
  if (d.nameHi.trim() !== initial.nameHi.trim()) patch.nameHi = d.nameHi.trim() || null;
  if (d.description.trim() !== initial.description.trim())
    patch.description = d.description.trim() || null;
  if (d.descriptionHi.trim() !== initial.descriptionHi.trim())
    patch.descriptionHi = d.descriptionHi.trim() || null;
  return Object.keys(patch).length === 0
    ? { ok: false, problem: "nothing" }
    : { ok: true, patch };
}

// --- slots ----------------------------------------------------------------------------------

export interface SlotCreateDraft {
  /** `YYYY-MM-DDTHH:mm`, IST wall clock (datetime-local). */
  starts: string;
  ends: string;
  capacity: string;
}

export type SlotCreateProblem =
  "times" | "order" | "tooLong" | "past" | "capacity" | "tooMany";

/** A slot lasts at most 24 hours (the API refuses longer). */
export const MAX_SLOT_HOURS = 24;

/**
 * A new slot: both times, ordered, starting in the future, capacity 1..the puja's capacity.
 * Overlap with the puja's other open slots is the API's call (409 SLOT_OVERLAP).
 */
export function buildSlotCreate(
  d: SlotCreateDraft,
  pujaCapacity: number,
  now: Date = new Date(),
): { ok: true; body: SlotCreateBody } | { ok: false; problem: SlotCreateProblem } {
  const startsAt = istLocalToIso(d.starts);
  const endsAt = istLocalToIso(d.ends);
  if (!startsAt || !endsAt) return { ok: false, problem: "times" };
  if (endsAt <= startsAt) return { ok: false, problem: "order" };
  if (
    new Date(endsAt).getTime() - new Date(startsAt).getTime() >
    MAX_SLOT_HOURS * 3_600_000
  )
    return { ok: false, problem: "tooLong" };
  if (new Date(startsAt).getTime() <= now.getTime())
    return { ok: false, problem: "past" };
  const capacity = parseCapacity(d.capacity);
  if (capacity === null) return { ok: false, problem: "capacity" };
  if (capacity > pujaCapacity) return { ok: false, problem: "tooMany" };
  return { ok: true, body: { startsAt, endsAt, capacity } };
}

export type SlotCapacityProblem = "capacity" | "belowBooked" | "tooMany";

/** A new capacity for an existing slot: never below the seats already booked, never above the puja's. */
export function buildSlotCapacity(
  text: string,
  booked: number,
  pujaCapacity: number | null,
): { ok: true; patch: SlotPatch } | { ok: false; problem: SlotCapacityProblem } {
  const capacity = parseCapacity(text);
  if (capacity === null) return { ok: false, problem: "capacity" };
  if (capacity < booked) return { ok: false, problem: "belowBooked" };
  if (pujaCapacity !== null && capacity > pujaCapacity)
    return { ok: false, problem: "tooMany" };
  return { ok: true, patch: { capacity } };
}

/** A pasted link: blank clears it, anything else must at least look like an https URL (the API normalises and allowlists). */
export function buildLinkPatch(
  field: "streamUrl" | "recordingUrl",
  text: string,
): { ok: true; patch: SlotPatch } | { ok: false; problem: "url" } {
  const value = text.trim();
  if (value === "") return { ok: true, patch: { [field]: null } };
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return { ok: false, problem: "url" };
  } catch {
    return { ok: false, problem: "url" };
  }
  return { ok: true, patch: { [field]: value } };
}

/** Can the slot still be edited? Not once it is over or cancelled (the API says SLOT_NOT_EDITABLE). */
export function slotEditable(
  slot: { status: string; endsAt: string },
  now: Date = new Date(),
): boolean {
  return slot.status !== "cancelled" && new Date(slot.endsAt).getTime() > now.getTime();
}

/** Reopening is only for slots that have not started (contract 6c). */
export function slotReopenable(
  slot: { status: string; startsAt: string },
  now: Date = new Date(),
): boolean {
  return slot.status === "closed" && new Date(slot.startsAt).getTime() > now.getTime();
}
