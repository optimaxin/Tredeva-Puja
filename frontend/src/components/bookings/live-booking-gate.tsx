"use client";

import { PhoneGate } from "@/components/auth/phone-gate";
import type { BookablePuja } from "@/lib/bookings/bookable";
import { BookingFlow } from "./booking-flow";

/** The real booking flow, behind sign-in and phone verification (PhoneGate). */
export function LiveBookingGate({ puja }: { puja: BookablePuja }) {
  return (
    <PhoneGate>
      <BookingFlow puja={puja} />
    </PhoneGate>
  );
}
