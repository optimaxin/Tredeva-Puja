"use client";

import { useLocale, useTranslations } from "next-intl";
import type { BookingEvent } from "@/lib/api/bookings";
import { isBookingStatus } from "@/lib/bookings/status";
import { formatDateTimeIst } from "@/lib/bookings/time";

/** Events that are not a status change (`refund_rejected` keeps the status): they get their own label. */
const EVENT_LABELS = ["refund_rejected", "refund_completed"] as const;
const eventLabelKey = (event: string) =>
  (EVENT_LABELS as readonly string[]).includes(event) ? event : null;

/** Status history from `events[]`, oldest first; the latest entry is the current state. */
export function BookingTimeline({ events }: { events: BookingEvent[] }) {
  const t = useTranslations("booking");
  const locale = useLocale();
  const label = (event: BookingEvent): string => {
    const key = eventLabelKey(event.event);
    if (key) return t(`timelineEvent.${key as (typeof EVENT_LABELS)[number]}`);
    return isBookingStatus(event.toStatus) ? t(`status.${event.toStatus}`) : event.toStatus;
  };
  const ordered = [...events].sort((a, b) => a.at.localeCompare(b.at));
  if (ordered.length === 0)
    return <p className="type-body-sm text-ctx-muted">{t("detail.noEvents")}</p>;
  return (
    <ol className="flex flex-col gap-0" aria-label={t("detail.timeline")}>
      {ordered.map((event, i) => {
        const last = i === ordered.length - 1;
        return (
          <li
            key={`${event.at}-${event.event}-${i}`}
            aria-current={last ? "step" : undefined}
            className="relative flex gap-4 pb-5 last:pb-0"
          >
            <span
              aria-hidden="true"
              className={
                last
                  ? "relative z-10 mt-1.5 size-3 shrink-0 rounded-full bg-gold ring-4 ring-gold/25"
                  : "relative z-10 mt-1.5 size-3 shrink-0 rounded-full bg-ink/30"
              }
            />
            {!last ? (
              <span
                aria-hidden="true"
                className="absolute top-4 bottom-0 left-[5px] w-px bg-ink/15"
              />
            ) : null}
            <div className="min-w-0">
              <p className="type-label text-ctx-heading">
                {label(event)}
              </p>
              <p className="type-body-sm text-ctx-muted">
                {formatDateTimeIst(event.at, locale)}
              </p>
              {event.reason ? (
                <p className="type-body-sm [overflow-wrap:anywhere] text-ctx-body">
                  {event.reason}
                </p>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
