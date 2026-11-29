"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { PhoneGate } from "@/components/auth/phone-gate";
import { ChadawaCheckout } from "./chadawa-checkout";

function WithParams() {
  const params = useSearchParams();
  return (
    <ChadawaCheckout
      initialTempleSlug={params.get("temple") ?? undefined}
      initialOfferingId={params.get("offering") ?? undefined}
    />
  );
}

/** The chadawa checkout behind sign-in and phone verification; reads ?temple= and ?offering= from a temple page link. */
export function ChadawaGate() {
  return (
    <PhoneGate>
      <Suspense fallback={null}>
        <WithParams />
      </Suspense>
    </PhoneGate>
  );
}
