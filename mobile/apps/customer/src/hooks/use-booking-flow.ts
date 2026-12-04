import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useApi, useQuery } from "./use-customer";
import { createInputFor, quoteInputFor, type BookingDraft } from "../lib/booking-draft";
import { createIdempotencyKeys, stableStringify } from "../lib/idempotency";
import { runPayment, type PayResult } from "../lib/pay-flow";
import { openCheckout } from "../lib/razorpay";
import type { BookingDetail, Quote } from "../lib/types";

/** Slots for the chosen day (offline slots depend on the address, so it is part of the key). */
export function useSlots(pujaTypeId: string, draft: BookingDraft) {
  const api = useApi();
  const enabled = !!draft.mode && !!draft.date && (draft.mode === "online" || !!draft.addressId);
  return useQuery(
    () => api.bookings.slots({ pujaTypeId, mode: draft.mode!, date: draft.date!, addressId: draft.addressId ?? undefined }),
    [api, pujaTypeId, draft.mode, draft.date, draft.addressId],
    enabled,
  );
}

/** The price for the chosen slot; refetched on `refresh` (also when it expires). */
export function useQuote(pujaTypeId: string, draft: BookingDraft, active: boolean) {
  const api = useApi();
  const input = quoteInputFor(draft, pujaTypeId);
  const key = JSON.stringify(input);
  return useQuery(() => api.bookings.quote(input!), [api, key], active && !!input);
}

/**
 * Create + pay. One keys object per screen mount, so a retry of the same draft reuses the same Idempotency-Keys;
 * the booking from a first attempt is kept so a retry pays the same booking instead of creating another.
 */
export function useCheckout(pujaTypeId: string, brandName: string, themeColor: string) {
  const api = useApi();
  const keys = useMemo(() => createIdempotencyKeys(), []);
  const booking = useRef<BookingDetail | null>(null);
  const lastInput = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PayResult | null>(null);
  const mounted = useRef(true);
  useEffect(() => () => void (mounted.current = false), []);

  const pay = useCallback(
    async (draft: BookingDraft) => {
      const input = createInputFor(draft, pujaTypeId);
      if (!input || busy) return;
      // A changed draft is a new intent: forget the earlier booking and keys so a stale slot is never paid for.
      const fingerprint = stableStringify(input);
      if (lastInput.current !== null && lastInput.current !== fingerprint) {
        booking.current = null;
        keys.reset();
      }
      lastInput.current = fingerprint;
      setBusy(true);
      const r = await runPayment(
        { api: api.bookings, keys, checkout: openCheckout, brandName, themeColor },
        input,
        booking.current,
      );
      if ("booking" in r && r.booking) booking.current = r.booking;
      if (mounted.current) {
        setResult(r);
        setBusy(false);
      }
    },
    [api, busy, keys, pujaTypeId, brandName, themeColor],
  );
  return { pay, busy, result, clear: () => setResult(null) };
}

export type { Quote };
