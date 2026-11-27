"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  bookingsApi as defaultApi,
  errorCode,
  type BookingDetail,
  type BookingsApi,
  type Quote,
} from "@/lib/api/bookings";
import type { BookablePuja } from "@/lib/bookings/bookable";
import { createIdempotencyKeys, stableStringify } from "@/lib/bookings/idempotency";
import { priceChanged } from "@/lib/bookings/quote";
import {
  applyChange,
  createInputFor,
  emptyDraft,
  isStepComplete,
  nextStep,
  previousStep,
  quoteInputFor,
  type BookingDraft,
  type BookingLanguage,
  type StepKey,
} from "@/lib/bookings/stepper";

export type QuoteState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; quote: Quote; changed: boolean }
  | { status: "error"; error: unknown };

/** Starting draft: the only priced mode is preselected so a one-mode puja starts ready. */
function initialDraft(puja: BookablePuja, language: BookingLanguage): BookingDraft {
  const draft = emptyDraft(language);
  return puja.modes.length === 1 ? { ...draft, mode: puja.modes[0]!.mode } : draft;
}

export interface BookingFlow {
  step: StepKey;
  draft: BookingDraft;
  quote: QuoteState;
  /** The booking created by the pay step (payment_pending), reused across payment retries. */
  booking: BookingDetail | null;
  setBooking: (booking: BookingDetail | null) => void;
  update: (patch: Partial<BookingDraft>) => void;
  canContinue: boolean;
  goNext: () => void;
  goBack: () => void;
  goTo: (step: StepKey) => void;
  /** Re-prices the current draft (after expiry or QUOTE_EXPIRED). */
  requote: () => void;
  /** Idempotency keys of this booking attempt (see lib/bookings/idempotency.ts). */
  keys: ReturnType<typeof createIdempotencyKeys>;
  /** Body of POST /bookings for the current draft, or null when incomplete. */
  createInput: ReturnType<typeof createInputFor>;
}

export function useBookingFlow(
  puja: BookablePuja,
  language: BookingLanguage,
  api: Pick<BookingsApi, "quote"> = defaultApi,
): BookingFlow {
  const [draft, setDraft] = useState<BookingDraft>(() => initialDraft(puja, language));
  const [step, setStep] = useState<StepKey>("mode");
  const [outcome, setOutcome] = useState<{ id: string; state: QuoteState } | null>(null);
  const [booking, setBooking] = useState<BookingDetail | null>(null);
  const [keys] = useState(() => createIdempotencyKeys());
  const previousQuote = useRef<Quote | null>(null);
  const [requoteTick, setRequoteTick] = useState(0);

  const quoteInput = useMemo(() => quoteInputFor(draft, puja.id), [draft, puja.id]);
  const createInput = useMemo(() => createInputFor(draft, puja.id), [draft, puja.id]);
  const quoteKey = quoteInput ? stableStringify(quoteInput) : null;

  // A changed draft means a different booking: forget the one already created.
  const createKey = createInput ? stableStringify(createInput) : null;
  const lastCreateKey = useRef(createKey);
  useEffect(() => {
    if (lastCreateKey.current !== createKey) {
      lastCreateKey.current = createKey;
      setBooking(null);
    }
  }, [createKey]);

  // Price the draft whenever the review/pay steps are showing it. The result is tagged with the
  // request it answers, so anything else (a changed draft, a refresh) reads as "loading".
  const requestId = `${quoteKey}#${requoteTick}`;
  useEffect(() => {
    if (step !== "review" || !quoteInput) return;
    let cancelled = false;
    api.quote(quoteInput).then(
      (next) => {
        if (cancelled) return;
        const changed = priceChanged(previousQuote.current, next);
        previousQuote.current = next;
        setOutcome({ id: requestId, state: { status: "ready", quote: next, changed } });
      },
      (error: unknown) => {
        if (!cancelled) setOutcome({ id: requestId, state: { status: "error", error } });
      },
    );
    return () => {
      cancelled = true;
    };
    // quoteKey stands for quoteInput.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, quoteKey, requoteTick, api]);

  const quote: QuoteState = !quoteInput
    ? { status: "idle" }
    : outcome?.id === requestId
      ? outcome.state
      : step === "review"
        ? { status: "loading" }
        : outcome?.state.status === "ready" && step === "pay"
          ? outcome.state
          : { status: "idle" };

  const update = useCallback(
    (patch: Partial<BookingDraft>) => setDraft((d) => applyChange(d, patch)),
    [],
  );

  const requote = useCallback(() => setRequoteTick((n) => n + 1), []);

  const goTo = useCallback((next: StepKey) => setStep(next), []);
  const goNext = useCallback(() => setStep((s) => nextStep(draft.mode, s)), [draft.mode]);
  const goBack = useCallback(
    () => setStep((s) => previousStep(draft.mode, s)),
    [draft.mode],
  );

  return {
    step,
    draft,
    quote,
    booking,
    setBooking,
    update,
    canContinue: isStepComplete(step, draft),
    goNext,
    goBack,
    goTo,
    requote,
    keys,
    createInput,
  };
}

/** Slot-related errors send the customer back to pick another time. */
export const SLOT_ERROR_CODES = new Set([
  "SLOT_UNAVAILABLE",
  "LEAD_TIME_TOO_SHORT",
  "ADDRESS_NOT_SERVICEABLE",
]);

export const isSlotError = (error: unknown): boolean =>
  SLOT_ERROR_CODES.has(errorCode(error) ?? "");
