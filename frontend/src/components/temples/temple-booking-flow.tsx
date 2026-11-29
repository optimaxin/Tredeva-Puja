"use client";

import { ArrowLeftIcon, ClockIcon, LockIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { ChoiceCard } from "@/components/bookings/choice-card";
import { useNow } from "@/components/bookings/use-now";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Select } from "@/components/ui/field";
import { Section } from "@/components/ui/section";
import { Link, useRouter } from "@/i18n/navigation";
import { errorCode } from "@/lib/api/bookings";
import { templesApi, type TemplesApi } from "@/lib/api/temples";
import { BRAND_NAME } from "@/lib/brand";
import { createIdempotencyKeys } from "@/lib/bookings/idempotency";
import { formatMoney } from "@/lib/bookings/money";
import {
  CheckoutLoadError,
  loadRazorpay,
  openCheckout,
  type CheckoutOutcome,
  type RazorpayOptions,
} from "@/lib/bookings/razorpay";
import {
  formatCountdown,
  formatDateKey,
  formatTimeIst,
  istDateKey,
  secondsUntil,
  upcomingDates,
} from "@/lib/bookings/time";
import { pickName, templeName } from "@/lib/temples/format";
import { payTempleBooking, SCOPE_BOOK, SCOPE_BOOK_PAY } from "@/lib/temples/pay-flow";
import { serializeNameList } from "@/lib/temples/sankalp";
import type {
  TempleBookingView,
  TempleDetail,
  TemplePuja,
  TempleSlot,
  ViewingMode,
} from "@/lib/temples/types";
import { SankalpFields } from "./sankalp-fields";

const THEME_COLOR = "#1b1464";
/** How far ahead the slot picker looks. */
export const SLOT_WINDOW_DAYS = 30;

type Api = Pick<
  TemplesApi,
  | "get"
  | "pujas"
  | "slots"
  | "book"
  | "payBooking"
  | "verifyBooking"
  | "fakeCapture"
  | "bookingMine"
>;

type Loaded<T> =
  | { status: "loading" }
  | { status: "ready"; data: T }
  | { status: "error"; error: unknown };

type PayState =
  | { status: "idle" }
  | { status: "working" }
  | { status: "closed"; failure: string | null }
  | { status: "confirming"; bookingId: string }
  | { status: "refunded" }
  | { status: "error"; error: unknown };

/** Slots of the next 30 days, grouped by IST calendar day. */
export function groupSlotsByDay(slots: readonly TempleSlot[]): Map<string, TempleSlot[]> {
  const days = new Map<string, TempleSlot[]>();
  for (const slot of [...slots].sort((a, b) => a.startsAt.localeCompare(b.startsAt))) {
    const key = istDateKey(new Date(slot.startsAt));
    days.set(key, [...(days.get(key) ?? []), slot]);
  }
  return days;
}

export const isSlotBookable = (slot: TempleSlot) =>
  slot.status === "open" && slot.seatsLeft > 0;

/**
 * Book a temple puja: pick a slot, how you take part (live / in person / recording), optional sankalp
 * names, then pay. The seat is held (15 min) once you press Pay and released if you do not finish.
 * Rendered inside PhoneGate.
 */
export function TempleBookingFlow({
  slug,
  pujaId,
  api = templesApi,
  checkout = async (
    options: Omit<RazorpayOptions, "handler" | "modal">,
  ): Promise<CheckoutOutcome> => openCheckout(await loadRazorpay(), options),
}: {
  slug: string;
  pujaId: string;
  api?: Api;
  checkout?: (
    options: Omit<RazorpayOptions, "handler" | "modal">,
  ) => Promise<CheckoutOutcome>;
}) {
  const t = useTranslations("temples.book");
  const tm = useTranslations("temples.modes");
  const locale = useLocale();
  const router = useRouter();
  const describe = useIdentityErrorMessage();
  const keys = useRef(createIdempotencyKeys()).current;

  const [info, setInfo] = useState<Loaded<{ temple: TempleDetail; puja: TemplePuja }>>({
    status: "loading",
  });
  const [slots, setSlots] = useState<Loaded<TempleSlot[]>>({ status: "loading" });
  const [day, setDay] = useState("");
  const [slotId, setSlotId] = useState("");
  const [mode, setMode] = useState<ViewingMode | "">("");
  const [names, setNames] = useState<string[]>([""]);
  const [booking, setBooking] = useState<TempleBookingView | null>(null);
  const [pay, setPay] = useState<PayState>({ status: "idle" });
  const [notice, setNotice] = useState<string | null>(null);
  const inFlight = useRef(false);

  const fetchInfo = useCallback(() => {
    Promise.all([api.get(slug), api.pujas(slug)]).then(
      ([temple, list]) => {
        const puja = list.items.find((p) => p.id === pujaId);
        if (!puja)
          return setInfo({ status: "error", error: new Error("PUJA_NOT_FOUND") });
        setInfo({ status: "ready", data: { temple, puja } });
        if (puja.viewingModes.length === 1) setMode(puja.viewingModes[0]!);
      },
      (error: unknown) => setInfo({ status: "error", error }),
    );
  }, [api, slug, pujaId]);
  const loadInfo = useCallback(() => {
    setInfo({ status: "loading" });
    fetchInfo();
  }, [fetchInfo]);
  useEffect(() => {
    fetchInfo();
  }, [fetchInfo]);

  const fetchSlots = useCallback(() => {
    const dates = upcomingDates(new Date(), SLOT_WINDOW_DAYS);
    api.slots(pujaId, { from: dates[0], to: dates[dates.length - 1] }).then(
      (r) => setSlots({ status: "ready", data: r.items ?? [] }),
      (error: unknown) => setSlots({ status: "error", error }),
    );
  }, [api, pujaId]);
  const loadSlots = useCallback(() => {
    setSlots({ status: "loading" });
    fetchSlots();
  }, [fetchSlots]);
  useEffect(() => {
    fetchSlots();
  }, [fetchSlots]);

  const days = useMemo(
    () =>
      slots.status === "ready"
        ? groupSlotsByDay(slots.data)
        : new Map<string, TempleSlot[]>(),
    [slots],
  );
  const dayKeys = [...days.keys()];
  const activeDay = day && days.has(day) ? day : (dayKeys[0] ?? "");
  const daySlots = days.get(activeDay) ?? [];
  const slot =
    slots.status === "ready" ? slots.data.find((s) => s.id === slotId) : undefined;

  const now = useNow(booking !== null && booking.holdExpiresAt !== null);
  const holdSeconds = booking?.holdExpiresAt
    ? secondsUntil(booking.holdExpiresAt, now)
    : null;

  const ready =
    info.status === "ready" && slot !== undefined && isSlotBookable(slot) && mode !== "";
  const working = pay.status === "working";

  async function startPay() {
    if (inFlight.current || info.status !== "ready" || !slot || mode === "") return;
    inFlight.current = true;
    setPay({ status: "working" });
    setNotice(null);
    try {
      let held = booking;
      // A held seat that has run out is gone: book again with a new key.
      // (The API already reads a run-out hold as `expired`, with no `holdExpiresAt`.)
      if (
        held &&
        (held.status === "expired" ||
          (held.holdExpiresAt && secondsUntil(held.holdExpiresAt, new Date()) === 0))
      ) {
        keys.rotate(SCOPE_BOOK);
        keys.rotate(SCOPE_BOOK_PAY);
        held = null;
        setBooking(null);
      }
      if (!held) {
        const input = { viewingMode: mode, sankalpNames: serializeNameList(names) };
        try {
          held = await api.book(
            slot.id,
            input,
            keys.keyFor(SCOPE_BOOK, { slotId: slot.id, ...input }),
          );
        } catch (error) {
          const code = errorCode(error);
          if (code === "SLOT_FULL" || code === "SLOT_CLOSED") {
            setNotice(t(code === "SLOT_FULL" ? "slotFull" : "slotClosed"));
            setSlotId("");
            loadSlots();
            return setPay({ status: "idle" });
          }
          return setPay({ status: "error", error });
        }
        setBooking(held);
      }
      if (held.status === "confirmed") {
        return router.push(`/account/temple-bookings/${held.id}`);
      }
      const result = await payTempleBooking(
        { api, keys, checkout, brandName: BRAND_NAME, themeColor: THEME_COLOR },
        held,
      );
      if (result.kind === "paid")
        return router.push(`/account/temple-bookings/${result.view.id}`);
      if (result.kind === "closed")
        return setPay({ status: "closed", failure: result.failure });
      if (result.kind === "confirming")
        return setPay({ status: "confirming", bookingId: held.id });
      if (result.kind === "refunded") {
        setBooking(null);
        keys.reset();
        return setPay({ status: "refunded" });
      }
      if (errorCode(result.error) === "HOLD_EXPIRED") {
        // The seat was released while the customer was paying: start again with a fresh booking.
        setBooking(null);
        keys.reset();
        setNotice(t("holdExpiredBookAgain"));
        loadSlots();
        return setPay({ status: "idle" });
      }
      setPay({ status: "error", error: result.error });
    } finally {
      inFlight.current = false;
    }
  }

  useEffect(() => {
    if (ready) loadRazorpay().catch(() => undefined);
  }, [ready]);

  if (info.status === "loading") {
    return (
      <Section variant="ivory" underNav size="compact">
        <ListSkeleton rows={2} label={t("loading")} />
      </Section>
    );
  }
  if (info.status === "error") {
    return (
      <Section
        variant="ivory"
        underNav
        size="compact"
        innerClassName="flex flex-col gap-4"
      >
        <ErrorNotice onRetry={loadInfo} retryLabel={t("retry")}>
          {info.error instanceof Error && info.error.message === "PUJA_NOT_FOUND"
            ? t("pujaNotFound")
            : `${t("loadError")} ${describe(info.error)}`}
        </ErrorNotice>
        <Button asChild variant="secondary-light" className="self-start">
          <Link href={`/temples/${slug}`}>{t("backToTemple")}</Link>
        </Button>
      </Section>
    );
  }
  const { temple, puja } = info.data;

  return (
    <Section variant="ivory" underNav size="compact" innerClassName="flex flex-col gap-6">
      <header className="flex flex-col gap-3">
        <Link
          href={`/temples/${slug}`}
          className="inline-flex min-h-11 items-center gap-2 type-body-sm text-ctx-muted hover:text-ctx-heading"
        >
          <ArrowLeftIcon aria-hidden="true" className="size-4" />
          {t("backToTemple")}
        </Link>
        <h1 className="type-h1 [overflow-wrap:anywhere] text-ctx-heading">
          {t("title", { puja: pickName(puja.name, puja.nameHi, locale) })}
        </h1>
        <p className="type-body text-ctx-body">
          {t("subtitle", {
            temple: templeName(temple, locale),
            price: formatMoney(puja.pricePaise),
          })}
        </p>
      </header>

      <Card className="flex max-w-3xl flex-col gap-5" data-testid="slot-picker">
        <h2 className="type-h2 text-ctx-heading">{t("slot.title")}</h2>
        {slots.status === "loading" ? (
          <ListSkeleton rows={1} label={t("loading")} />
        ) : null}
        {slots.status === "error" ? (
          <ErrorNotice onRetry={loadSlots} retryLabel={t("retry")}>
            {t("slot.loadError")} {describe(slots.error)}
          </ErrorNotice>
        ) : null}
        {slots.status === "ready" && dayKeys.length === 0 ? (
          <p className="type-body text-ctx-body" data-testid="no-slots">
            {t("slot.none")}
          </p>
        ) : null}
        {dayKeys.length > 0 ? (
          <>
            <Field label={t("slot.day")}>
              {(p) => (
                <Select
                  {...p}
                  value={activeDay}
                  onChange={(e) => {
                    setDay(e.target.value);
                    setSlotId("");
                  }}
                >
                  {dayKeys.map((k) => (
                    <option key={k} value={k}>
                      {formatDateKey(k, locale)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <div
              role="radiogroup"
              aria-label={t("slot.title")}
              className="flex flex-col gap-3"
            >
              {daySlots.map((s) => (
                <ChoiceCard
                  key={s.id}
                  name="slot"
                  value={s.id}
                  checked={slotId === s.id}
                  disabled={!isSlotBookable(s) || booking !== null}
                  onChange={() => setSlotId(s.id)}
                  title={`${formatTimeIst(s.startsAt, locale)} – ${formatTimeIst(s.endsAt, locale)}`}
                  aside={
                    isSlotBookable(s)
                      ? t("slot.seatsLeft", { count: s.seatsLeft })
                      : t(s.status === "closed" ? "slot.closed" : "slot.full")
                  }
                />
              ))}
            </div>
          </>
        ) : null}
      </Card>

      <Card className="flex max-w-3xl flex-col gap-4">
        <h2 className="type-h2 text-ctx-heading">{t("mode.title")}</h2>
        <div
          role="radiogroup"
          aria-label={t("mode.title")}
          className="flex flex-col gap-3"
        >
          {puja.viewingModes.map((m) => (
            <ChoiceCard
              key={m}
              name="mode"
              value={m}
              checked={mode === m}
              disabled={booking !== null}
              onChange={() => setMode(m)}
              title={tm(m)}
            >
              {tm(`${m}Hint`)}
            </ChoiceCard>
          ))}
        </div>
      </Card>

      <Card className="max-w-3xl">
        {booking ? (
          <div className="flex flex-col gap-2" data-testid="names-locked">
            <h2 className="type-h3 text-ctx-heading">{t("review.namesLocked")}</h2>
            <p className="type-body text-ctx-body">
              {serializeNameList(names)?.join(", ") ?? t("review.noNames")}
            </p>
          </div>
        ) : (
          <SankalpFields names={names} onChange={setNames} />
        )}
      </Card>

      <Card
        variant="cream"
        className="flex max-w-3xl flex-col gap-4"
        data-testid="booking-review"
      >
        <h2 className="type-h2 text-ctx-heading">{t("review.title")}</h2>
        <div className="flex items-baseline justify-between gap-4">
          <span className="type-h3 text-ctx-heading">{t("review.total")}</span>
          <span
            className="type-numeral text-3xl text-ctx-heading"
            data-testid="booking-total"
          >
            {formatMoney(puja.pricePaise)}
          </span>
        </div>
        <p className="type-body-sm text-ctx-muted">{t("review.holdNote")}</p>
        <p className="flex gap-2 type-body-sm text-ctx-muted">
          <LockIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {t("review.secure")}
        </p>
        {booking && holdSeconds !== null && booking.status === "held" ? (
          <p
            className="flex items-center gap-2 type-body-sm text-ctx-body"
            data-testid="hold-countdown"
          >
            <ClockIcon aria-hidden="true" className="size-4 shrink-0" />
            {holdSeconds > 0
              ? t("review.holdLeft", { time: formatCountdown(holdSeconds) })
              : t("review.holdExpired")}
          </p>
        ) : null}
        {notice ? (
          <p role="status" className="type-body-sm text-warning-ink">
            {notice}
          </p>
        ) : null}
        <div role="status" aria-live="polite" className="flex flex-col gap-3">
          {pay.status === "closed" ? (
            <p className="rounded-lg border border-warning/40 bg-warning/10 p-4 type-body-sm text-warning-ink">
              {pay.failure ? t("pay.failed", { reason: pay.failure }) : t("pay.closed")}
            </p>
          ) : null}
          {pay.status === "confirming" ? (
            <Card
              variant="plain"
              className="flex flex-col gap-3"
              data-testid="pay-confirming"
            >
              <h3 className="type-h3 text-ctx-heading">{t("pay.confirmingTitle")}</h3>
              <p className="type-body text-ctx-body">{t("pay.confirmingBody")}</p>
              <Button asChild size="sm" variant="primary-light" className="self-start">
                <Link href={`/account/temple-bookings/${pay.bookingId}`}>
                  {t("pay.viewBooking")}
                </Link>
              </Button>
            </Card>
          ) : null}
          {pay.status === "refunded" ? (
            <p className="rounded-lg border border-warning/40 bg-warning/10 p-4 type-body-sm text-warning-ink">
              {t("pay.refunded")}
            </p>
          ) : null}
        </div>
        {pay.status === "error" ? (
          <ErrorNotice>
            {pay.error instanceof CheckoutLoadError
              ? t("pay.scriptFailed")
              : describe(pay.error)}
          </ErrorNotice>
        ) : null}
        <Button
          variant="primary-light"
          size="lg"
          fullWidthMobile
          className="self-start"
          disabled={!ready || pay.status === "confirming" || pay.status === "refunded"}
          loading={working}
          loadingLabel={t("pay.working")}
          onClick={() => void startPay()}
        >
          {t("pay.button", { total: formatMoney(puja.pricePaise) })}
        </Button>
      </Card>
    </Section>
  );
}
