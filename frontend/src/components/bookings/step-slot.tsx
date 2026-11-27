"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import { ErrorNotice, useIdentityErrorMessage } from "@/components/account/feedback";
import { Pill } from "@/components/ui/badge";
import {
  bookingsApi as defaultApi,
  type BookingsApi,
  type SlotsResponse,
} from "@/lib/api/bookings";
import type { BookablePuja } from "@/lib/bookings/bookable";
import type { BookingDraft } from "@/lib/bookings/stepper";
import {
  formatDateKey,
  formatTimeIst,
  istDateKey,
  upcomingDates,
} from "@/lib/bookings/time";
import { cn } from "@/lib/utils";

const DAYS_AHEAD = 14;

type SlotsState =
  | { status: "idle" | "loading" }
  | { status: "ready"; data: SlotsResponse }
  | { status: "error"; error: unknown };

/** Step 3: pick a day (next 14 IST days), then a time. Only available / unavailable is shown. */
export function StepSlot({
  puja,
  draft,
  onChange,
  api = defaultApi,
  now,
}: {
  puja: BookablePuja;
  draft: BookingDraft;
  onChange: (patch: Partial<BookingDraft>) => void;
  api?: Pick<BookingsApi, "slots">;
  /** Injectable for tests. */
  now?: Date;
}) {
  const t = useTranslations("booking.flow.slot");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const [state, setState] = useState<SlotsState>({ status: "idle" });
  const [retry, setRetry] = useState(0);
  const [today] = useState(() => now ?? new Date());
  const dates = useMemo(() => upcomingDates(today, DAYS_AHEAD), [today]);
  const todayKey = istDateKey(today);
  const { mode, date, addressId } = draft;

  useEffect(() => {
    if (!mode || !date) return;
    let cancelled = false;
    api
      .slots({
        pujaTypeId: puja.id,
        mode,
        date,
        ...(addressId ? { addressId } : {}),
      })
      .then(
        (data) => !cancelled && setState({ status: "ready", data }),
        (error: unknown) => !cancelled && setState({ status: "error", error }),
      );
    return () => {
      cancelled = true;
    };
  }, [api, puja.id, mode, date, addressId, retry]);

  const loading = Boolean(date) && state.status !== "ready" && state.status !== "error";
  const slots = state.status === "ready" ? state.data.slots : [];
  const anyAvailable = slots.some((s) => s.available);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h2 className="type-h2 text-ctx-heading">{t("title")}</h2>
        <p className="mt-2 type-body text-ctx-body">{t("lead")}</p>
      </div>

      <div role="group" aria-label={t("dateLabel")} className="flex flex-wrap gap-2">
        {dates.map((key) => (
          <Pill
            key={key}
            selected={draft.date === key}
            onClick={() => {
              if (key === draft.date) return;
              setState({ status: "loading" });
              onChange({ date: key });
            }}
            className="flex-col gap-0 px-3 py-1"
          >
            <span className="type-body-sm">
              {key === todayKey
                ? t("today")
                : formatDateKey(key, locale, { weekday: "short" })}
            </span>
            <span>{formatDateKey(key, locale, { day: "numeric", month: "short" })}</span>
          </Pill>
        ))}
      </div>

      {date ? (
        <div className="flex flex-col gap-3" aria-busy={loading}>
          <h3 className="type-h3 text-ctx-heading">{t("slotsLabel")}</h3>
          {loading ? (
            <p role="status" className="type-body text-ctx-muted">
              {t("loading")}
            </p>
          ) : null}
          {state.status === "error" ? (
            <ErrorNotice
              onRetry={() => {
                setState({ status: "loading" });
                setRetry((n) => n + 1);
              }}
              retryLabel={t("retry")}
            >
              {t("loadError")} {describe(state.error)}
            </ErrorNotice>
          ) : null}
          {state.status === "ready" && !anyAvailable ? (
            <p className="type-body text-ctx-body" data-testid="no-slots">
              {t("none")}
            </p>
          ) : null}
          {state.status === "ready" && slots.length > 0 ? (
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-5">
              {slots.map((slot) => {
                const time = formatTimeIst(slot.startsAt, locale);
                const selected = draft.slotStartsAt === slot.startsAt;
                return (
                  <li key={slot.startsAt}>
                    <Pill
                      selected={selected}
                      disabled={!slot.available}
                      aria-label={slot.available ? time : t("slotUnavailable", { time })}
                      onClick={() => onChange({ slotStartsAt: slot.startsAt })}
                      className={cn(
                        "w-full px-2",
                        !slot.available && "cursor-not-allowed line-through opacity-50",
                      )}
                    >
                      {time}
                    </Pill>
                  </li>
                );
              })}
            </ul>
          ) : null}
          <p className="type-body-sm text-ctx-muted">{t("timezone")}</p>
        </div>
      ) : null}
    </div>
  );
}
