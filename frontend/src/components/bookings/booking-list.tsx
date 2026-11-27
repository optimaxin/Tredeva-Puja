"use client";

import { CalendarIcon, MapPinIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Select } from "@/components/ui/field";
import { Link } from "@/i18n/navigation";
import {
  bookingsApi as defaultApi,
  type BookingStatus,
  type BookingSummary,
  type BookingsApi,
} from "@/lib/api/bookings";
import { formatMoney } from "@/lib/bookings/money";
import { BOOKING_STATUSES, isBookingStatus } from "@/lib/bookings/status";
import { formatDateTimeIst } from "@/lib/bookings/time";
import { pickText } from "@/lib/catalog/format";
import { StatusBadge } from "./status-badge";

const PAGE_SIZE = 20;

type ListState =
  | { status: "loading" }
  | { status: "ready"; items: BookingSummary[]; nextCursor: string | null }
  | { status: "error"; error: unknown };

export function BookingCard({ booking }: { booking: BookingSummary }) {
  const t = useTranslations("booking.list");
  const locale = useLocale();
  const name = pickText(booking.pujaType.nameEn, booking.pujaType.nameHi, locale);
  return (
    <Card interactive className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="type-h3 [overflow-wrap:anywhere] text-ctx-heading">
            <Link
              href={`/account/bookings/${booking.id}`}
              className="after:absolute after:inset-0 after:content-['']"
            >
              {name}
            </Link>
          </h2>
          <p className="type-body-sm text-ctx-muted">
            {t("code", { code: booking.code })}
          </p>
        </div>
        <StatusBadge status={booking.status} />
      </div>
      <p className="flex items-center gap-2 type-body text-ctx-body">
        <CalendarIcon aria-hidden="true" className="size-4 shrink-0" />
        {formatDateTimeIst(booking.scheduledFor, locale)}
      </p>
      {booking.city ? (
        <p className="flex items-center gap-2 type-body text-ctx-body">
          <MapPinIcon aria-hidden="true" className="size-4 shrink-0" />
          {booking.mode === "online" ? t("online") : booking.city}
        </p>
      ) : null}
      <p className="type-numeral text-2xl text-ctx-heading">
        {formatMoney(booking.totalPaise)}
      </p>
    </Card>
  );
}

/** /account/bookings: newest first, filter by status, "Load more" follows the cursor. */
export function BookingList({ api = defaultApi }: { api?: Pick<BookingsApi, "list"> }) {
  const t = useTranslations("booking.list");
  const ts = useTranslations("booking.status");
  const describe = useIdentityErrorMessage();
  const [filter, setFilter] = useState<BookingStatus | "">("");
  const [state, setState] = useState<ListState>({ status: "loading" });
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    api.list({ status: filter || undefined, limit: PAGE_SIZE }).then(
      (page) =>
        !cancelled &&
        setState({ status: "ready", items: page.items, nextCursor: page.nextCursor }),
      (error: unknown) => !cancelled && setState({ status: "error", error }),
    );
    return () => {
      cancelled = true;
    };
  }, [api, filter, attempt]);

  async function loadMore() {
    if (state.status !== "ready" || !state.nextCursor) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await api.list({
        status: filter || undefined,
        cursor: state.nextCursor,
        limit: PAGE_SIZE,
      });
      setState({
        status: "ready",
        items: [...state.items, ...page.items],
        nextCursor: page.nextCursor,
      });
    } catch (e) {
      setMoreError(describe(e));
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="max-w-xs">
        <Field label={t("filterLabel")}>
          {(p) => (
            <Select
              {...p}
              value={filter}
              onChange={(e) => {
                const v = e.target.value;
                setState({ status: "loading" });
                setFilter(isBookingStatus(v) ? v : "");
              }}
            >
              <option value="">{t("all")}</option>
              {BOOKING_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {ts(s)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>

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
          data-testid="bookings-empty"
        >
          <h2 className="type-h3 text-ctx-heading">
            {filter ? t("emptyFilteredTitle") : t("emptyTitle")}
          </h2>
          <p className="type-body text-ctx-body">
            {filter ? t("emptyFilteredBody") : t("emptyBody")}
          </p>
          {!filter ? (
            <Button asChild variant="primary-light">
              <Link href="/pujas">{t("browse")}</Link>
            </Button>
          ) : null}
        </Card>
      ) : null}

      {state.status === "ready" && state.items.length > 0 ? (
        <>
          <ul aria-label={t("listLabel")} className="flex flex-col gap-4">
            {state.items.map((b) => (
              <li key={b.id}>
                <BookingCard booking={b} />
              </li>
            ))}
          </ul>
          {moreError ? <ErrorNotice>{moreError}</ErrorNotice> : null}
          {state.nextCursor ? (
            <Button
              variant="secondary-light"
              onClick={loadMore}
              loading={loadingMore}
              loadingLabel={t("loading")}
              className="self-center"
            >
              {t("loadMore")}
            </Button>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
