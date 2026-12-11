import type { BookingMode, CreateBookingInput, PanditTier, QuoteInput } from "./types";

export const ALL_STEPS = ["mode", "address", "slot", "details", "review"] as const;
export type StepKey = (typeof ALL_STEPS)[number];
export const BOOKING_LANGUAGES = ["hi", "en"] as const;
export type BookingLanguage = (typeof BOOKING_LANGUAGES)[number];
export const DETAIL_LIMITS = { sankalpName: 100, gotra: 60, notes: 500 } as const;

export interface BookingDraft {
  mode: BookingMode | null;
  tier: PanditTier;
  addressId: string | null;
  date: string | null;
  slotStartsAt: string | null;
  /** Who the puja is for (saved family member); picking one fills sankalpName and gotra. */
  familyMemberId: string | null;
  sankalpName: string;
  gotra: string;
  language: BookingLanguage;
  notes: string;
}

export const emptyDraft = (language: BookingLanguage = "hi"): BookingDraft => ({
  mode: null, tier: "standard", addressId: null, date: null, slotStartsAt: null, familyMemberId: null,
  sankalpName: "", gotra: "", language, notes: "",
});

/** Online bookings have no address step. */
export const stepsFor = (mode: BookingMode | null): StepKey[] =>
  mode === "online" ? ALL_STEPS.filter((s) => s !== "address") : [...ALL_STEPS];

export function nextStep(mode: BookingMode | null, current: StepKey): StepKey {
  const steps = stepsFor(mode);
  return steps[Math.min(steps.indexOf(current) + 1, steps.length - 1)]!;
}
export function previousStep(mode: BookingMode | null, current: StepKey): StepKey {
  const steps = stepsFor(mode);
  return steps[Math.max(steps.indexOf(current) - 1, 0)]!;
}

export type DetailsErrors = Partial<Record<"sankalpName" | "gotra" | "notes", "tooLong">>;
export function validateDetails(draft: BookingDraft): DetailsErrors {
  const errors: DetailsErrors = {};
  for (const f of ["sankalpName", "gotra", "notes"] as const) {
    if (draft[f].trim().length > DETAIL_LIMITS[f]) errors[f] = "tooLong";
  }
  return errors;
}

export function isStepComplete(step: StepKey, draft: BookingDraft): boolean {
  switch (step) {
    case "mode": return draft.mode !== null;
    case "address": return draft.mode === "online" || draft.addressId !== null;
    case "slot": return draft.slotStartsAt !== null;
    case "details": return Object.keys(validateDetails(draft)).length === 0;
    case "review": return true;
  }
}

/** Applies a change and drops what it invalidates, so a stale slot or quote can never be paid for. */
export function applyChange(draft: BookingDraft, patch: Partial<BookingDraft>): BookingDraft {
  const next = { ...draft, ...patch };
  const modeChanged = patch.mode !== undefined && patch.mode !== draft.mode;
  const addressChanged = patch.addressId !== undefined && patch.addressId !== draft.addressId;
  const tierChanged = patch.tier !== undefined && patch.tier !== draft.tier;
  const dateChanged = patch.date !== undefined && patch.date !== draft.date;
  if ((modeChanged || addressChanged || tierChanged || dateChanged) && patch.slotStartsAt === undefined) {
    next.slotStartsAt = null;
  }
  if (modeChanged && next.mode === "online") {
    next.addressId = null;
    next.tier = "standard";
  }
  return next;
}

export function quoteInputFor(draft: BookingDraft, pujaTypeId: string): QuoteInput | null {
  if (!draft.mode || !draft.slotStartsAt) return null;
  if (draft.mode === "offline" && !draft.addressId) return null;
  return {
    pujaTypeId,
    mode: draft.mode,
    scheduledFor: draft.slotStartsAt,
    ...(draft.mode === "offline" ? { addressId: draft.addressId!, tier: draft.tier } : {}),
  };
}

const trimmed = (v: string) => v.trim() || undefined;
export function createInputFor(draft: BookingDraft, pujaTypeId: string): CreateBookingInput | null {
  const quote = quoteInputFor(draft, pujaTypeId);
  if (!quote) return null;
  return { ...quote, familyMemberId: draft.familyMemberId ?? undefined, sankalpName: trimmed(draft.sankalpName), gotra: trimmed(draft.gotra), language: draft.language, notes: trimmed(draft.notes) };
}
