"use client";

import { PhoneGate } from "@/components/auth/phone-gate";
import type { SamplePuja } from "@/content/sample/pages";
import { BookingSoonView } from "./booking-soon";

/**
 * The booking page body: requires sign-in and a verified phone number (PhoneGate) before the
 * booking content. A client component so the server page can stay as it is and just pass the
 * (serialisable) puja and locale through.
 */
export function BookingGate({ puja, locale }: { puja: SamplePuja; locale: string }) {
  return (
    <PhoneGate>
      <BookingSoonView puja={puja} locale={locale} />
    </PhoneGate>
  );
}
