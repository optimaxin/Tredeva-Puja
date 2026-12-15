"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import { ErrorNotice, useIdentityErrorMessage } from "@/components/account/feedback";
import { SparklesIcon } from "lucide-react";
import {
  bookingsApi as defaultApi,
  type BookingsApi,
  type Slot,
  type SlotsResponse,
} from "@/lib/api/bookings";
import { groupByMonth } from "@/lib/bookings/calendar";
import type { BookablePuja } from "@/lib/bookings/bookable";
import type { BookingDraft } from "@/lib/bookings/stepper";
import {
  formatDateKey,
  formatTimeIst,
  istDateKey,
  upcomingDates,
} from "@/lib/bookings/time";
import { cn } from "@/lib/utils";

/** The calendar offers today and the next 29 days: one month ahead. */
const DAYS_AHEAD = 30;

type SlotsState =
  | { status: "idle" | "loading" }
  | { status: "ready"; data: SlotsResponse }
  | { status: "error"; error: unknown };

/**
 * Step 3: pick a day (a one-month calendar, IST), then a time. Only available / unavailable is shown. Slots that start
 * inside a Shubh Muhurat are set apart in their own highlighted group with the higher price called out.
 */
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
  const slots = useMemo(
    () => (state.status === "ready" ? state.data.slots : []),
    [state],
  );
  const anyAvailable = slots.some((s) => s.available);
  const months = useMemo(() => groupByMonth(dates), [dates]);
  // Muhurat slots, grouped per window, kept apart from the regular times so nobody mistakes one for the other.
  const muhurats = useMemo(() => {
    const groups = new Map<
      string,
      { muhurat: NonNullable<Slot["muhurat"]>; slots: Slot[] }
    >();
    for (const slot of slots) {
      if (!slot.muhurat) continue;
      const g = groups.get(slot.muhurat.id) ?? { muhurat: slot.muhurat, slots: [] };
      g.slots.push(slot);
      groups.set(slot.muhurat.id, g);
    }
    return [...groups.values()];
  }, [slots]);
  const regular = slots.filter((s) => !s.muhurat);
  const first = slots[0];
  const minutes = first
    ? Math.round(
        (new Date(first.endsAt).getTime() - new Date(first.startsAt).getTime()) / 60_000,
      )
    : 0;
  const lengthText =
    minutes <= 0
      ? ""
      : minutes < 60
        ? t("lengthMinutes", { m: minutes })
        : minutes % 60 === 0
          ? t("lengthHours", { h: minutes / 60 })
          : t("lengthBoth", { h: Math.floor(minutes / 60), m: minutes % 60 });

  const slotButton = (slot: Slot) => {
    // The slot is as long as the puja: show the whole range (4:00 pm – 6:00 pm for a 2-hour puja).
    const time = `${formatTimeIst(slot.startsAt, locale)} – ${formatTimeIst(slot.endsAt, locale)}`;
    const selected = draft.slotStartsAt === slot.startsAt;
    const m = slot.muhurat;
    const mName = m ? (locale === "hi" && m.nameHi) || m.nameEn : "";
    const label = !slot.available
      ? t("slotUnavailable", { time })
      : m
        ? t("muhuratSlotLabel", { time, name: mName })
        : time;
    return (
      <li key={slot.startsAt}>
        <button
          type="button"
          aria-pressed={selected}
          disabled={!slot.available}
          aria-label={label}
          data-muhurat={m ? "true" : undefined}
          onClick={() => onChange({ slotStartsAt: slot.startsAt })}
          className={cn(
            "flex min-h-11 w-full cursor-pointer flex-col items-center justify-center rounded-pill border px-2 py-1 type-label transition-[background-color,color,border-color] duration-200",
            m
              ? selected
                ? "border-transparent bg-gold text-indigo-deep"
                : "border-gold bg-gold/15 text-ctx-heading hover:bg-gold/25"
              : selected
                ? "border-transparent bg-ctx-solid text-ctx-solid-fg"
                : "border-ctx-line text-ctx-heading hover:border-ctx-accent",
            !slot.available && "cursor-not-allowed line-through opacity-50",
          )}
        >
          {time}
        </button>
      </li>
    );
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h2 className="type-h2 text-ctx-heading">{t("title")}</h2>
        <p className="mt-2 type-body text-ctx-body">{t("lead")}</p>
      </div>

      <div role="group" aria-label={t("dateLabel")} className="flex flex-col gap-5">
        <p className="type-body-sm text-ctx-muted">{t("datesLead")}</p>
        {months.map((month) => (
          <div key={month.month} className="max-w-xl">
            <h3 className="mb-2 type-label text-ctx-heading">
              {formatDateKey(month.first, locale, { month: "long", year: "numeric" })}
            </h3>
            <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
              {Array.from({ length: 7 }, (_, i) => (
                <span
                  key={i}
                  aria-hidden="true"
                  className="pb-1 text-center type-body-sm text-ctx-muted"
                >
                  {formatDateKey(`2024-01-0${i + 1}`, locale, { weekday: "short" })}
                </span>
              ))}
              {Array.from({ length: month.lead }, (_, i) => (
                <span key={`lead-${i}`} aria-hidden="true" />
              ))}
              {month.days.map((key) => {
                const selected = draft.date === key;
                const isToday = key === todayKey;
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={selected}
                    aria-label={`${isToday ? `${t("today")}, ` : ""}${formatDateKey(key, locale, { weekday: "long", day: "numeric", month: "long" })}`}
                    onClick={() => {
                      if (key === draft.date) return;
                      setState({ status: "loading" });
                      onChange({ date: key });
                    }}
                    className={cn(
                      "flex min-h-12 flex-col items-center justify-center rounded-lg border px-1 py-1 transition-[background-color,color,border-color] duration-200",
                      selected
                        ? "border-transparent bg-ctx-solid text-ctx-solid-fg"
                        : "cursor-pointer border-ctx-line text-ctx-heading hover:border-ctx-accent",
                      isToday && !selected && "border-gold",
                    )}
                  >
                    <span className="type-label tabular-nums">
                      {formatDateKey(key, locale, { day: "numeric" })}
                    </span>
                    {isToday ? (
                      <span className="text-[0.65rem] leading-none uppercase">
                        {t("today")}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {date ? (
        <div className="flex flex-col gap-4" aria-busy={loading}>
          <h3 className="type-h3 text-ctx-heading">{t("slotsLabel")}</h3>
          {lengthText ? (
            <p className="type-body-sm text-ctx-muted" data-testid="slot-length">
              {t("lengthNote", { length: lengthText })}
            </p>
          ) : null}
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

          {muhurats.map(({ muhurat, slots: group }) => {
            const name = (locale === "hi" && muhurat.nameHi) || muhurat.nameEn;
            return (
              <section
                key={muhurat.id}
                aria-label={t("muhuratTitle", { name })}
                data-testid="muhurat-group"
                className="rounded-lg border border-gold bg-gold/10 p-4 sm:p-5"
              >
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <SparklesIcon aria-hidden="true" className="size-5 text-ctx-accent" />
                  <h4 className="type-label text-ctx-heading">
                    {t("muhuratTitle", { name })}
                  </h4>
                </div>
                <p className="mt-1 mb-3 type-body-sm text-ctx-body">{t("muhuratNote")}</p>
                <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
                  {group.map(slotButton)}
                </ul>
              </section>
            );
          })}

          {regular.length > 0 ? (
            <div className="flex flex-col gap-2">
              {muhurats.length > 0 ? (
                <h4 className="type-label text-ctx-muted">{t("regularTitle")}</h4>
              ) : null}
              <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
                {regular.map(slotButton)}
              </ul>
            </div>
          ) : null}
          <p className="type-body-sm text-ctx-muted">{t("timezone")}</p>
        </div>
      ) : null}
    </div>
  );
}
