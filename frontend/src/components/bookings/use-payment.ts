"use client";

import { useCallback, useRef, useState } from "react";
import { bookingsApi, type BookingDetail, type BookingsApi } from "@/lib/api/bookings";
import { BRAND_NAME } from "@/lib/brand";
import { runPayment, type PayDeps } from "@/lib/bookings/pay-flow";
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

export interface UsePayment {
  state: PaymentState;
  pay: () => void;
}

export function usePayment(
  flow: Pick<
    BookingFlow,
    "createInput" | "booking" | "setBooking" | "keys" | "requote" | "goTo"
  >,
  onPaid: (booking: BookingDetail) => void,
  api: Pick<
    BookingsApi,
    "create" | "pay" | "verify" | "fakeCapture" | "get"
  > = bookingsApi,
  checkout: PayDeps["checkout"] = async (options) =>
    openCheckout(await loadRazorpay(), options),
): UsePayment {
  const [state, setState] = useState<PaymentState>({ status: "idle" });
  const inFlight = useRef(false);
  const { createInput, booking, setBooking, keys, requote, goTo } = flow;

  const pay = useCallback(async () => {
    // A second click while an attempt runs must not start another one.
    if (inFlight.current || !createInput) return;
    inFlight.current = true;
    setState({ status: "working" });
    try {
      const result = await runPayment(
        { api, keys, checkout, brandName: BRAND_NAME, themeColor: THEME_COLOR },
        createInput,
        booking,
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
      if (result.kind === "closed")
        return setState({ status: "closed", failure: result.failure });
      if (result.kind === "not-configured") return setState({ status: "not-configured" });
      if (result.kind === "confirming")
        return setState({ status: "confirming", bookingId: result.booking.id });
      setState({ status: "error", error: result.error });
    } finally {
      inFlight.current = false;
    }
  }, [api, keys, checkout, createInput, booking, setBooking, requote, goTo, onPaid]);

  return { state, pay: () => void pay() };
}
