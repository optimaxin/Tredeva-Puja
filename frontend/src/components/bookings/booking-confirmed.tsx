"use client";

import {
  CalendarDaysIcon,
  CheckIcon,
  MapPinIcon,
  SparklesIcon,
  UserRoundCheckIcon,
  VideoIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import { bookingsApi as defaultApi, type BookingsApi } from "@/lib/api/bookings";
import { formatMoney } from "@/lib/bookings/money";
import { formatDateTimeIst } from "@/lib/bookings/time";
import { pickText } from "@/lib/catalog/format";
import { useBookingPoll } from "./use-booking-poll";

/** Gold sparkles around the tick: pure decoration, still when the visitor prefers reduced motion. */
const SPARKS = [
  "left-[8%] top-[18%]",
  "right-[10%] top-[10%]",
  "left-[18%] bottom-[14%]",
  "right-[16%] bottom-[20%]",
  "left-[44%] top-[2%]",
] as const;

function Detail({
  icon,
  label,
  children,
}: {
  icon: React.ReactNode;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start gap-3">
      <span className="text-gold-deep mt-0.5" aria-hidden="true">
        {icon}
      </span>
      <div className="min-w-0">
        <dt className="type-body-sm text-ctx-muted">{label}</dt>
        <dd className="type-body [overflow-wrap:anywhere] text-ctx-heading">
          {children}
        </dd>
      </div>
    </div>
  );
}

/**
 * Where a paid booking lands: a clear "your puja is booked", what was booked and when, what happens
 * next, and one button to the booking. The booking is read (and kept fresh) like the booking page, so
 * a payment that is still being confirmed shows a calm "confirming" line and then turns into the
 * celebration by itself.
 */
export function BookingConfirmedView({
  id,
  api = defaultApi,
}: {
  id: string;
  api?: BookingsApi;
}) {
  const t = useTranslations("booking.confirmed");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const { state, reload } = useBookingPoll(id, api);

  if (state.status === "loading") return <ListSkeleton rows={3} label={t("loading")} />;
  if (state.status === "error") {
    return (
      <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
        {t("loadError")} {describe(state.error)}
      </ErrorNotice>
    );
  }

  const b = state.data;
  const name = pickText(b.pujaType.nameEn, b.pujaType.nameHi, locale);
  const confirming = b.status === "payment_pending" || b.status === "created";
  const closed = ["cancelled", "failed", "refunded"].includes(b.status);
  const online = b.mode === "online";

  if (closed) {
    return (
      <Card variant="cream" className="flex max-w-2xl flex-col gap-4">
        <h2 className="type-h2 text-ctx-heading">{t("closedTitle")}</h2>
        <p className="type-body text-ctx-body">{t("closedBody")}</p>
        <Button asChild variant="primary-light" className="self-start">
          <Link href={`/account/bookings/${b.id}`}>{t("viewBooking")}</Link>
        </Button>
      </Card>
    );
  }

  return (
    <div
      className="mx-auto flex max-w-2xl flex-col gap-6"
      data-testid="booking-confirmed"
    >
      <div className="relative flex flex-col items-center gap-4 px-4 py-6 text-center">
        {SPARKS.map((position, i) => (
          <SparklesIcon
            key={position}
            aria-hidden="true"
            style={{ animationDelay: `${300 + i * 120}ms` }}
            className={`absolute ${position} size-5 animate-in text-gold duration-700 fill-mode-both zoom-in-50 fade-in motion-reduce:animate-none`}
          />
        ))}
        <span
          aria-hidden="true"
          className="grid size-24 animate-in place-items-center rounded-full bg-gold/15 ring-8 ring-gold/10 duration-500 zoom-in-50 fade-in motion-reduce:animate-none"
        >
          <span className="grid size-16 place-items-center rounded-full bg-gold text-ink shadow-card">
            <CheckIcon className="size-9 stroke-[3]" />
          </span>
        </span>
        <h2
          className="animate-in type-h1 text-ctx-heading delay-200 duration-500 fill-mode-both fade-in slide-in-from-bottom-2 motion-reduce:animate-none"
          data-testid="booked-title"
        >
          {confirming ? t("confirmingTitle") : t("title")}
        </h2>
        <p className="max-w-md type-lead text-ctx-body">
          {confirming ? t("confirmingBody") : t("lead", { puja: name })}
        </p>
        <p
          className="rounded-full border border-gold/40 bg-gold/10 px-4 py-1.5 font-ui text-sm font-medium tracking-wide text-ctx-heading"
          data-testid="booked-code"
        >
          {t("code", { code: b.code })}
        </p>
      </div>

      <Card className="flex flex-col gap-5">
        <h3 className="type-h3 text-ctx-heading">{name}</h3>
        <dl className="grid gap-5 sm:grid-cols-2">
          <Detail icon={<CalendarDaysIcon className="size-5" />} label={t("when")}>
            {formatDateTimeIst(b.scheduledFor, locale)}
            <span className="block type-body-sm text-ctx-muted">
              {t("duration", { minutes: b.durationMinutes })}
            </span>
          </Detail>
          <Detail
            icon={
              online ? (
                <VideoIcon className="size-5" />
              ) : (
                <MapPinIcon className="size-5" />
              )
            }
            label={t("where")}
          >
            {online
              ? t("online")
              : [b.address?.line1, b.address?.city].filter(Boolean).join(", ") || b.city}
          </Detail>
          {b.sankalpName ? (
            <Detail icon={<UserRoundCheckIcon className="size-5" />} label={t("sankalp")}>
              {b.sankalpName}
              {b.gotra ? (
                <span className="block type-body-sm text-ctx-muted">
                  {t("gotra", { gotra: b.gotra })}
                </span>
              ) : null}
            </Detail>
          ) : null}
          <Detail
            icon={<span className="font-ui text-base leading-5">₹</span>}
            label={t("paid")}
          >
            <span data-testid="booked-amount">{formatMoney(b.totalPaise)}</span>
          </Detail>
        </dl>
      </Card>

      <Card variant="cream" className="flex flex-col gap-4">
        <h3 className="type-h3 text-ctx-heading">{t("nextTitle")}</h3>
        <ol className="flex flex-col gap-4">
          {(["pandit", "prepare", "day"] as const).map((key, i) => (
            <li key={key} className="flex gap-3">
              <span
                aria-hidden="true"
                className="grid size-7 shrink-0 place-items-center rounded-full bg-ink font-ui text-sm font-medium text-on-dark"
              >
                {i + 1}
              </span>
              <div>
                <p className="type-body font-medium text-ctx-heading">
                  {t(`next.${key}.title`)}
                </p>
                <p className="type-body-sm text-ctx-body">
                  {key === "day" && online
                    ? t("next.day.bodyOnline")
                    : t(`next.${key}.body`)}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </Card>

      <div className="flex flex-col gap-3 sm:flex-row">
        <Button asChild variant="primary-light" className="sm:flex-1">
          <Link href={`/account/bookings/${b.id}`}>{t("viewBooking")}</Link>
        </Button>
        <Button asChild variant="secondary-light" className="sm:flex-1">
          <Link href="/pujas">{t("bookAnother")}</Link>
        </Button>
      </div>
    </div>
  );
}
