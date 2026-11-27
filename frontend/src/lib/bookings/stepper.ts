import type {
  BookingMode,
  CreateBookingInput,
  PanditTier,
  QuoteInput,
} from "@/lib/api/bookings";

/** Booking flow steps in order. Online bookings have no address step. */
export const ALL_STEPS = ["mode", "address", "slot", "details", "review", "pay"] as const;
export type StepKey = (typeof ALL_STEPS)[number];

export const BOOKING_LANGUAGES = ["hi", "en"] as const;
export type BookingLanguage = (typeof BOOKING_LANGUAGES)[number];

export const DETAIL_LIMITS = { sankalpName: 100, gotra: 60, notes: 500 } as const;

export interface BookingDraft {
  mode: BookingMode | null;
  tier: PanditTier;
  addressId: string | null;
  /** IST calendar day, YYYY-MM-DD. */
  date: string | null;
  /** ISO instant of the chosen slot. */
  slotStartsAt: string | null;
  familyMemberId: string | null;
  sankalpName: string;
  gotra: string;
  language: BookingLanguage;
  notes: string;
}

export const emptyDraft = (language: BookingLanguage = "hi"): BookingDraft => ({
  mode: null,
  tier: "standard",
  addressId: null,
  date: null,
  slotStartsAt: null,
  familyMemberId: null,
  sankalpName: "",
  gotra: "",
  language,
  notes: "",
});

export function stepsFor(mode: BookingMode | null): StepKey[] {
  return mode === "online" ? ALL_STEPS.filter((s) => s !== "address") : [...ALL_STEPS];
}

export function nextStep(mode: BookingMode | null, current: StepKey): StepKey {
  const steps = stepsFor(mode);
  const i = steps.indexOf(current);
  return steps[Math.min(i + 1, steps.length - 1)]!;
}

export function previousStep(mode: BookingMode | null, current: StepKey): StepKey {
  const steps = stepsFor(mode);
  const i = steps.indexOf(current);
  return steps[Math.max(i - 1, 0)]!;
}

export type DetailsErrors = Partial<Record<"sankalpName" | "gotra" | "notes", "tooLong">>;

export function validateDetails(draft: BookingDraft): DetailsErrors {
  const errors: DetailsErrors = {};
  for (const field of ["sankalpName", "gotra", "notes"] as const) {
    if (draft[field].trim().length > DETAIL_LIMITS[field]) errors[field] = "tooLong";
  }
  return errors;
}

/** Whether the data of a step is complete (the step's Continue button is enabled). */
export function isStepComplete(step: StepKey, draft: BookingDraft): boolean {
  switch (step) {
    case "mode":
      return draft.mode !== null;
    case "address":
      return draft.mode === "online" || draft.addressId !== null;
    case "slot":
      return draft.slotStartsAt !== null;
    case "details":
      return Object.keys(validateDetails(draft)).length === 0;
    case "review":
    case "pay":
      return true;
  }
}

/** The first step that still needs input, or `review` when everything before it is done. */
export function firstIncompleteStep(draft: BookingDraft): StepKey {
  const steps = stepsFor(draft.mode);
  return (
    steps.find((s) => s !== "review" && s !== "pay" && !isStepComplete(s, draft)) ??
    "review"
  );
}

/**
 * Applies a change and drops what it invalidates, so a stale slot or quote can never be paid for:
 * a new mode, address or tier clears the chosen slot; a new date clears the slot; going online
 * forgets the address.
 */
export function applyChange(
  draft: BookingDraft,
  patch: Partial<BookingDraft>,
): BookingDraft {
  const next = { ...draft, ...patch };
  const modeChanged = patch.mode !== undefined && patch.mode !== draft.mode;
  const addressChanged =
    patch.addressId !== undefined && patch.addressId !== draft.addressId;
  const tierChanged = patch.tier !== undefined && patch.tier !== draft.tier;
  const dateChanged = patch.date !== undefined && patch.date !== draft.date;
  if (modeChanged || addressChanged || tierChanged || dateChanged) {
    if (patch.slotStartsAt === undefined) next.slotStartsAt = null;
  }
  if (modeChanged && next.mode === "online") next.addressId = null;
  if (modeChanged && next.mode === "online") next.tier = "standard";
  if (dateChanged && patch.slotStartsAt === undefined) next.slotStartsAt = null;
  return next;
}

/** Body of POST /bookings/quote; null until the draft can be priced. */
export function quoteInputFor(
  draft: BookingDraft,
  pujaTypeId: string,
): QuoteInput | null {
  if (!draft.mode || !draft.slotStartsAt) return null;
  if (draft.mode === "offline" && !draft.addressId) return null;
  return {
    pujaTypeId,
    mode: draft.mode,
    scheduledFor: draft.slotStartsAt,
    ...(draft.mode === "offline"
      ? { addressId: draft.addressId!, tier: draft.tier }
      : {}),
  };
}

const trimmed = (value: string) => value.trim() || undefined;

/** Body of POST /bookings; null until the draft can be priced. */
export function createInputFor(
  draft: BookingDraft,
  pujaTypeId: string,
): CreateBookingInput | null {
  const quote = quoteInputFor(draft, pujaTypeId);
  if (!quote) return null;
  return {
    ...quote,
    familyMemberId: draft.familyMemberId ?? undefined,
    sankalpName: trimmed(draft.sankalpName),
    gotra: trimmed(draft.gotra),
    language: draft.language,
    notes: trimmed(draft.notes),
  };
}
