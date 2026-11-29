"use client";

import { PhoneGate } from "@/components/auth/phone-gate";
import { TempleBookingFlow } from "./temple-booking-flow";

/** The temple puja booking behind sign-in and phone verification. */
export function TempleBookingGate({ slug, pujaId }: { slug: string; pujaId: string }) {
  return (
    <PhoneGate>
      <TempleBookingFlow slug={slug} pujaId={pujaId} />
    </PhoneGate>
  );
}
