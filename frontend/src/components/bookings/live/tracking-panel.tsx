"use client";

import { NavigationIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Card } from "@/components/ui/card";
import type { BookingStatus, BookingTracking } from "@/lib/api/bookings";
import { useLiveTracking } from "./use-live-tracking";

export const TRACKING_STATUSES: readonly BookingStatus[] = [
  "pandit_en_route",
  "pandit_arrived",
];

/** True when the panel has anything to say: the pandit is travelling or has just arrived. */
export const showTracking = (
  status: BookingStatus,
  tracking: BookingTracking | null | undefined,
): boolean => TRACKING_STATUSES.includes(status) && tracking != null;

/**
 * Map-less live tracking: how far away the pandit is (ETA), when we last heard from their phone,
 * and a gentle notice when updates stop. Coordinates are never shown.
 */
export function TrackingPanel({
  bookingId,
  status,
  tracking,
}: {
  bookingId: string;
  status: BookingStatus;
  tracking: BookingTracking | null;
}) {
  const t = useTranslations("live.tracking");
  const live = useLiveTracking(bookingId, tracking, status === "pandit_en_route");
  const arrived = status === "pandit_arrived";
  const ageSeconds = live.ageMs === null ? null : Math.round(live.ageMs / 1000);

  return (
    <Card className="flex flex-col gap-3" data-testid="tracking-panel">
      <h2 className="flex items-center gap-2 type-h3 text-ctx-heading">
        <NavigationIcon aria-hidden="true" className="size-6 text-ctx-accent" />
        {t("title")}
      </h2>
      <div role="status" aria-live="polite" className="flex flex-col gap-2">
        {arrived ? (
          <p className="type-body text-ctx-heading">{t("arrived")}</p>
        ) : (
          <>
            <p className="type-body text-ctx-heading">
              {live.etaMinutes !== null
                ? t("eta", { minutes: live.etaMinutes })
                : live.lastPoint
                  ? t("onTheWay")
                  : t("waiting")}
            </p>
            {live.distanceKm !== null ? (
              <p className="type-body-sm text-ctx-body">
                {t("distance", { km: Math.round(live.distanceKm * 10) / 10 })}
              </p>
            ) : null}
            {ageSeconds !== null ? (
              <p className="type-body-sm text-ctx-muted" data-testid="tracking-age">
                {ageSeconds < 60
                  ? t("updatedSeconds", { seconds: ageSeconds })
                  : t("updatedMinutes", { minutes: Math.floor(ageSeconds / 60) })}
              </p>
            ) : null}
            {live.stale ? (
              <p
                className="rounded-lg border border-warning/40 bg-warning/10 p-3 type-body-sm text-warning-ink"
                data-testid="tracking-stale"
              >
                {t("stale")}
              </p>
            ) : null}
          </>
        )}
      </div>
    </Card>
  );
}
