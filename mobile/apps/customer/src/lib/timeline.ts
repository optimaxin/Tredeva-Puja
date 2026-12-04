import type { BookingEvent } from "./types";

export interface TimelineRow {
  key: string;
  /** Translation key (booking.status.<status> or booking.timelineEvent.<event>). */
  labelKey: string;
  at: string;
  reason: string | null;
}

const OWN_LABELS = new Set(["refund_rejected", "refund_completed"]);

/** Newest first; refund events carry their own copy, everything else is labelled by the status it moved to. */
export function timelineRows(events: readonly BookingEvent[]): TimelineRow[] {
  return [...events]
    .sort((a, b) => b.at.localeCompare(a.at))
    .map((e, i) => ({
      key: `${e.at}-${e.event}-${i}`,
      labelKey: OWN_LABELS.has(e.event) ? `booking.timelineEvent.${e.event}` : `booking.status.${e.toStatus}`,
      at: e.at,
      reason: e.reason,
    }));
}
