"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { bookingsApi, type BookingDetail, type BookingsApi } from "@/lib/api/bookings";
import { BRAND_NAME } from "@/lib/brand";
import {
  prepareOrder,
  runPayment,
  type PayDeps,
  type PreparedOrder,
} from "@/lib/bookings/pay-flow";
import { loadRazorpay, openCheckout } from "@/lib/bookings/razorpay";
import type { BookingFlow } from "./use-booking-flow";

/** Brand indigo (design.md), for the Checkout popup header. */
const THEME_COLOR = "#1b1464";

export type PaymentState =
  | { status: "idle" }
  | { status: "working" }
  /** The popup closed without paying (`failure` = Razorpay's reason when an attempt failed). */
  | { status: "closed"; failure: string | null }
  | { status: "not-configured" }
  /** Paid, but the early confirmation did not reach us: the booking page will catch up. */
  | { status: "confirming"; bookingId: string }
  /** Paid, but the payment could not confirm the booking: a full refund has started. */
  | { status: "refunded"; bookingId: string }
  | { status: "error"; error: unknown };

/** A prepared order older than this is dropped (the quote and the order may have expired). */
const PREPARED_MAX_AGE_MS = 4 * 60_000;

export interface UsePayment {
  state: PaymentState;
  pay: () => void;
}

/** Why the customer left the payment window without paying. */
export type DropReason = "closed" | "failed";

export function usePayment(
  flow: Pick<
    BookingFlow,
    "createInput" | "booking" | "setBooking" | "keys" | "requote" | "goTo"
  >,
  onPaid: (booking: BookingDetail) => void,
  onDropped: ((booking: BookingDetail, reason: DropReason) => void) | null = null,
  /** True while the Pay step shows: the booking and order are then got ahead of the click. */
  prepareAhead = false,
  api: Pick<
    BookingsApi,
    "create" | "pay" | "verify" | "fakeCapture" | "get"
  > = bookingsApi,
  checkout: PayDeps["checkout"] = async (options) =>
    openCheckout(await loadRazorpay(), options),
): UsePayment {
  const [state, setState] = useState<PaymentState>({ status: "idle" });
  const inFlight = useRef(false);
  const prepared = useRef<{ at: number; job: Promise<PreparedOrder | null> } | null>(
    null,
  );
  const { createInput, booking, setBooking, keys, requote, goTo } = flow;
  const deps = useMemo<PayDeps>(
    () => ({ api, keys, checkout, brandName: BRAND_NAME, themeColor: THEME_COLOR }),
    [api, keys, checkout],
  );

  // Create the booking and its order while the customer reads the Pay step, so the click only has
  // to open Checkout (the script is loaded here too).
  const wanted = prepareAhead && !!createInput;
  useEffect(() => {
    if (!wanted || !createInput || prepared.current) return;
    loadRazorpay().catch(() => undefined);
    const job = prepareOrder(deps, createInput, booking).then((result) => {
      if (!result) prepared.current = null;
      else setBooking(result.booking);
      return result;
    });
    prepared.current = { at: Date.now(), job };
    // Once per visit to the Pay step: later changes to the booking must not start a second one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted]);

  const pay = useCallback(async () => {
    // A second click while an attempt runs must not start another one.
    if (inFlight.current || !createInput) return;
    inFlight.current = true;
    setState({ status: "working" });
    try {
      let ready: PreparedOrder | null = null;
      const job = prepared.current;
      prepared.current = null; // one use: a retry goes through the API (same keys, same order)
      if (job && Date.now() - job.at < PREPARED_MAX_AGE_MS) ready = await job.job;
      const result = await runPayment(
        deps,
        createInput,
        ready?.booking ?? booking,
        ready?.order ?? null,
      );
      if (result.kind === "paid") return onPaid(result.booking);
      if (result.kind === "quote-expired") {
        setBooking(result.booking);
        requote();
        goTo("review");
        return setState({ status: "idle" });
      }
      if (result.kind === "refund-started") {
        // The booking can no longer be paid: forget it, so a new attempt starts a new booking.
        setBooking(null);
        keys.reset();
        return setState({ status: "refunded", bookingId: result.booking.id });
      }
      if ("booking" in result && result.booking) setBooking(result.booking);
      if (result.kind === "closed") {
        setState({ status: "closed", failure: result.failure });
        return onDropped?.(result.booking, result.failure ? "failed" : "closed");
      }
      if (result.kind === "not-configured") return setState({ status: "not-configured" });
      if (result.kind === "confirming")
        return setState({ status: "confirming", bookingId: result.booking.id });
      setState({ status: "error", error: result.error });
    } finally {
      inFlight.current = false;
    }
  }, [deps, createInput, booking, setBooking, keys, requote, goTo, onPaid, onDropped]);

  return { state, pay: () => void pay() };
}
