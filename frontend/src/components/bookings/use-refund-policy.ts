"use client";

import { useEffect, useState } from "react";
import { bookingsApi, type RefundPolicy } from "@/lib/api/bookings";

/**
 * The public refund policy for the review step's cancellation summary. Fails soft: while it
 * loads, on any error, and while the business has not confirmed the numbers (`isPlaceholder`),
 * the result is null and the summary stays numberless.
 */
export function useRefundPolicy(
  load: () => Promise<RefundPolicy> = () => bookingsApi.refundPolicy(),
): RefundPolicy | null {
  const [policy, setPolicy] = useState<RefundPolicy | null>(null);
  useEffect(() => {
    let cancelled = false;
    // `Promise.resolve().then` also catches a synchronous throw from `load`.
    Promise.resolve()
      .then(load)
      .then(
        (p) => !cancelled && setPolicy(p.isPlaceholder === false ? p : null),
        () => undefined,
      );
    return () => {
      cancelled = true;
    };
    // `load` is a fresh arrow each render by default: fetch once per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return policy;
}
