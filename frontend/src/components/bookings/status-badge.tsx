"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import type { BookingStatus } from "@/lib/api/bookings";
import { badgeVariantFor, isBookingStatus } from "@/lib/bookings/status";

/** The booking status as a coloured badge, in the active language. */
export function StatusBadge({ status }: { status: BookingStatus | string }) {
  const t = useTranslations("booking.status");
  if (!isBookingStatus(status)) return <Badge variant="neutral">{status}</Badge>;
  return (
    <Badge variant={badgeVariantFor(status)} data-status={status}>
      {t(status)}
    </Badge>
  );
}
