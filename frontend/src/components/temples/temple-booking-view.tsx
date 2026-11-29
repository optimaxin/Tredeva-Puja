"use client";

import { CalendarIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useNow } from "@/components/bookings/use-now";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import { templesApi as defaultApi, type TemplesApi } from "@/lib/api/temples";
import { formatMoney } from "@/lib/bookings/money";
import { formatDateTimeIst } from "@/lib/bookings/time";
import { pickName, templeName } from "@/lib/temples/format";
import { readNames } from "@/lib/temples/sankalp";
import { streamPhase } from "@/lib/temples/stream";
import type { TempleBookingStatus, TempleBookingView } from "@/lib/temples/types";
import { RecordingLink, StreamEmbed } from "./stream-embed";

const STATUS_VARIANT: Record<
  TempleBookingStatus,
  "success" | "warning" | "error" | "neutral"
> = {
  confirmed: "success",
  held: "warning",
  cancelled: "error",
  refunded: "neutral",
  expired: "neutral",
};

function StatusBadge({ status }: { status: TempleBookingStatus }) {
  const t = useTranslations("temples.bookingStatus");
  return <Badge variant={STATUS_VARIANT[status] ?? "neutral"}>{t(status)}</Badge>;
}

/** How often the page re-reads a live booking while its stream link has not appeared yet. */
export const STREAM_POLL_MS = 60_000;

/** /account/temple-bookings/<id>: the booking and, only when the API sends a link, the stream. */
export function TempleBookingDetail({
  id,
  api = defaultApi,
}: {
  id: string;
  api?: Pick<TemplesApi, "bookingMine">;
}) {
  const t = useTranslations("temples.myBooking");
  const tm = useTranslations("temples.modes");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const [state, setState] = useState<
    | { status: "loading" }
    | { status: "ready"; booking: TempleBookingView }
    | { status: "error"; error: unknown }
  >({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  const load = useCallback(
    () =>
      api.bookingMine(id).then(
        (booking) => setState({ status: "ready", booking }),
        (error: unknown) =>
          setState((s) => (s.status === "ready" ? s : { status: "error", error })),
      ),
    [api, id],
  );
  useEffect(() => {
    void load();
  }, [load, attempt]);

  const booking = state.status === "ready" ? state.booking : null;
  const now = useNow(booking !== null);
  const phase = booking ? streamPhase(booking, now) : "not-live";
  // The link appears 30 minutes before; re-read quietly until it does (and stop once the window is over).
  const waitingForLink =
    booking !== null && !booking.streamUrl && (phase === "waiting" || phase === "open");
  useEffect(() => {
    if (!waitingForLink) return;
    const timer = setInterval(() => void load(), STREAM_POLL_MS);
    return () => clearInterval(timer);
  }, [waitingForLink, load]);

  return (
    <div className="flex flex-col gap-6">
      <Button asChild variant="link" size="sm">
        <Link href="/account/temple-bookings">{t("back")}</Link>
      </Button>
      {state.status === "loading" ? <ListSkeleton rows={1} label={t("loading")} /> : null}
      {state.status === "error" ? (
        <ErrorNotice
          onRetry={() => {
            setState({ status: "loading" });
            setAttempt((n) => n + 1);
          }}
          retryLabel={t("retry")}
        >
          {t("loadError")} {describe(state.error)}
        </ErrorNotice>
      ) : null}
      {booking ? (
        <>
          <Card className="flex flex-col gap-4" data-testid="temple-booking">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="type-h2 [overflow-wrap:anywhere] text-ctx-heading">
                  {pickName(booking.puja.name, booking.puja.nameHi, locale)}
                </h2>
                <p className="type-body-sm text-ctx-muted">
                  {t("reference", { reference: booking.reference })}
                </p>
              </div>
              <StatusBadge status={booking.status} />
            </div>
            <dl className="grid gap-2 type-body text-ctx-body">
              <div className="flex flex-wrap justify-between gap-x-4">
                <dt className="text-ctx-muted">{t("temple")}</dt>
                <dd>
                  {templeName(booking.temple, locale)}, {booking.temple.city}
                </dd>
              </div>
              <div className="flex flex-wrap justify-between gap-x-4">
                <dt className="text-ctx-muted">{t("when")}</dt>
                <dd>{formatDateTimeIst(booking.slot.startsAt, locale)}</dd>
              </div>
              <div className="flex flex-wrap justify-between gap-x-4">
                <dt className="text-ctx-muted">{t("mode")}</dt>
                <dd>{tm(booking.viewingMode)}</dd>
              </div>
              {readNames(booking.sankalpNames).length > 0 ? (
                <div className="flex flex-wrap justify-between gap-x-4">
                  <dt className="text-ctx-muted">{t("names")}</dt>
                  <dd>{readNames(booking.sankalpNames).join(", ")}</dd>
                </div>
              ) : null}
              <div className="flex flex-wrap justify-between gap-x-4 border-t border-ctx-line pt-2">
                <dt className="text-ctx-muted">{t("price")}</dt>
                <dd className="font-ui tabular-nums">
                  {formatMoney(booking.pricePaise)}
                </dd>
              </div>
            </dl>
            {booking.status === "confirmed" && booking.viewingMode === "in_person" ? (
              <p className="type-body-sm text-ctx-body">{t("inPersonNote")}</p>
            ) : null}
            {booking.status === "held" ? (
              <p className="type-body-sm text-warning-ink">{t("heldNote")}</p>
            ) : null}
            {booking.status === "refunded" || booking.status === "cancelled" ? (
              <p className="type-body-sm text-ctx-muted">{t("closedNote")}</p>
            ) : null}
          </Card>
          <StreamEmbed booking={booking} now={now} />
          <RecordingLink booking={booking} />
        </>
      ) : null}
    </div>
  );
}

type ListState =
  | { status: "loading" }
  | { status: "ready"; items: TempleBookingView[]; nextCursor: string | null }
  | { status: "error"; error: unknown };

/** /account/temple-bookings: the customer's temple puja bookings, newest first. */
export function MyTempleBookings({
  api = defaultApi,
}: {
  api?: Pick<TemplesApi, "bookingsMine">;
}) {
  const t = useTranslations("temples.myBookings");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const [state, setState] = useState<ListState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [moreBusy, setMoreBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.bookingsMine().then(
      (page) =>
        !cancelled &&
        setState({ status: "ready", items: page.items, nextCursor: page.nextCursor }),
      (error: unknown) => !cancelled && setState({ status: "error", error }),
    );
    return () => {
      cancelled = true;
    };
  }, [api, attempt]);

  async function loadMore() {
    if (state.status !== "ready" || !state.nextCursor) return;
    setMoreBusy(true);
    try {
      const page = await api.bookingsMine({ cursor: state.nextCursor });
      setState({
        status: "ready",
        items: [...state.items, ...page.items],
        nextCursor: page.nextCursor,
      });
    } catch (error) {
      setState({ status: "error", error });
    } finally {
      setMoreBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {state.status === "loading" ? <ListSkeleton label={t("loading")} /> : null}
      {state.status === "error" ? (
        <ErrorNotice
          onRetry={() => {
            setState({ status: "loading" });
            setAttempt((n) => n + 1);
          }}
          retryLabel={t("retry")}
        >
          {t("loadError")} {describe(state.error)}
        </ErrorNotice>
      ) : null}
      {state.status === "ready" && state.items.length === 0 ? (
        <Card
          variant="cream"
          className="flex flex-col items-start gap-3"
          data-testid="temple-bookings-empty"
        >
          <h2 className="type-h3 text-ctx-heading">{t("emptyTitle")}</h2>
          <p className="type-body text-ctx-body">{t("emptyBody")}</p>
          <Button asChild variant="primary-light">
            <Link href="/temples">{t("browse")}</Link>
          </Button>
        </Card>
      ) : null}
      {state.status === "ready" && state.items.length > 0 ? (
        <>
          <ul aria-label={t("listLabel")} className="flex flex-col gap-4">
            {state.items.map((b) => (
              <li key={b.id}>
                <Card interactive className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="type-h3 [overflow-wrap:anywhere] text-ctx-heading">
                        <Link
                          href={`/account/temple-bookings/${b.id}`}
                          className="after:absolute after:inset-0 after:content-['']"
                        >
                          {pickName(b.puja.name, b.puja.nameHi, locale)} ·{" "}
                          {templeName(b.temple, locale)}
                        </Link>
                      </h2>
                      <p className="type-body-sm text-ctx-muted">
                        {t("reference", { reference: b.reference })}
                      </p>
                    </div>
                    <StatusBadge status={b.status} />
                  </div>
                  <p className="flex items-center gap-2 type-body text-ctx-body">
                    <CalendarIcon aria-hidden="true" className="size-4 shrink-0" />
                    {formatDateTimeIst(b.slot.startsAt, locale)}
                  </p>
                  <p className="type-numeral text-2xl text-ctx-heading">
                    {formatMoney(b.pricePaise)}
                  </p>
                </Card>
              </li>
            ))}
          </ul>
          {state.nextCursor ? (
            <Button
              variant="secondary-light"
              className="self-center"
              onClick={() => void loadMore()}
              loading={moreBusy}
              loadingLabel={t("loading")}
            >
              {t("loadMore")}
            </Button>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
