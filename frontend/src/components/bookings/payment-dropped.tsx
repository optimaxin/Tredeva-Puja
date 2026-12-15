"use client";

import { CircleAlertIcon, ShieldCheckIcon, TimerIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useRef, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Link, useRouter } from "@/i18n/navigation";
import {
  bookingsApi as defaultApi,
  errorCode,
  type BookingsApi,
} from "@/lib/api/bookings";
import { BRAND_NAME } from "@/lib/brand";
import { createIdempotencyKeys } from "@/lib/bookings/idempotency";
import { formatMoney } from "@/lib/bookings/money";
import { runPayment, type PayDeps } from "@/lib/bookings/pay-flow";
import { loadRazorpay, openCheckout } from "@/lib/bookings/razorpay";
import { formatCountdown, formatDateTimeIst, secondsUntil } from "@/lib/bookings/time";
import { pickText } from "@/lib/catalog/format";
import { RefundNotice } from "./refund-notice";
import { refundBannerFor } from "./booking-detail";
import { useBookingPoll } from "./use-booking-poll";
import { useNow } from "./use-now";
import type { DropReason } from "./use-payment";

/** Brand indigo, for the Checkout popup header (same as the Pay step). */
const THEME_COLOR = "#1b1464";

/**
 * Where the customer lands after leaving the payment window without paying: it says plainly that
 * nothing was booked yet, that money taken is returned, how long the seat is held, and offers one
 * button to try the payment again for the same booking (no need to fill the form again).
 */
export function PaymentDroppedView({
  id,
  reason,
  api = defaultApi,
  checkout = async (options) => openCheckout(await loadRazorpay(), options),
}: {
  id: string;
  reason: DropReason | null;
  api?: BookingsApi;
  checkout?: PayDeps["checkout"];
}) {
  const t = useTranslations("booking.dropped");
  const locale = useLocale();
  const router = useRouter();
  const describe = useIdentityErrorMessage();
  const { state, reload, apply } = useBookingPoll(id, api);
  const [keys] = useState(() => createIdempotencyKeys());
  const busy = useRef(false);
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [failedAgain, setFailedAgain] = useState<string | null>(null);

  const booking = state.status === "ready" ? state.data : null;
  const holdsSeat = booking?.status === "payment_pending";
  const now = useNow(holdsSeat);

  const retry = useCallback(async () => {
    if (!booking || busy.current) return;
    busy.current = true;
    setWorking(true);
    setProblem(null);
    setFailedAgain(null);
    try {
      void loadRazorpay().catch(() => undefined);
      const result = await runPayment(
        { api, keys, checkout, brandName: BRAND_NAME, themeColor: THEME_COLOR },
        null,
        booking,
      );
      if (result.kind === "paid" || result.kind === "confirming") {
        return router.replace(`/account/bookings/${booking.id}/booked`);
      }
      if (result.kind === "refund-started") {
        apply(result.booking);
        return;
      }
      if (result.kind === "closed") {
        return setFailedAgain(result.failure ?? "");
      }
      if (result.kind === "quote-expired") return setProblem(t("priceChanged"));
      if (result.kind === "not-configured") return setProblem(t("notConfigured"));
      setProblem(
        errorCode(result.error) === "SLOT_UNAVAILABLE"
          ? t("slotGone")
          : describe(result.error),
      );
    } finally {
      busy.current = false;
      setWorking(false);
    }
  }, [booking, api, keys, checkout, router, apply, describe, t]);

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
  const paid = ![
    "payment_pending",
    "created",
    "cancelled",
    "failed",
    "refunded",
  ].includes(b.status);
  const gone = ["cancelled", "failed", "refunded"].includes(b.status);
  const left = holdsSeat ? secondsUntil(b.quote.expiresAt, now) : 0;
  const banner = refundBannerFor(b);

  // The payment did go through after all (the confirmation was just slow).
  if (paid) {
    return (
      <Card
        variant="cream"
        className="flex max-w-2xl flex-col gap-4"
        data-testid="dropped-paid"
      >
        <h2 className="type-h2 text-ctx-heading">{t("paidTitle")}</h2>
        <p className="type-body text-ctx-body">{t("paidBody")}</p>
        <Button asChild variant="primary-light" className="self-start">
          <Link href={`/account/bookings/${b.id}/booked`}>{t("viewBooking")}</Link>
        </Button>
      </Card>
    );
  }

  const failure = failedAgain ?? (reason === "failed" ? "" : null);

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6" data-testid="payment-dropped">
      <div className="flex flex-col items-center gap-4 px-4 py-6 text-center">
        <span
          aria-hidden="true"
          className="grid size-20 animate-in place-items-center rounded-full bg-warning/15 text-warning-ink ring-8 ring-warning/10 duration-500 zoom-in-75 fade-in motion-reduce:animate-none"
        >
          <CircleAlertIcon className="size-10" />
        </span>
        <h2 className="type-h1 text-ctx-heading" data-testid="dropped-title">
          {failure !== null ? t("failedTitle") : t("title")}
        </h2>
        <p className="max-w-md type-lead text-ctx-body">
          {failure !== null ? t("failedLead") : t("lead")}
        </p>
      </div>

      <Card className="flex flex-col gap-3">
        <h3 className="type-h3 text-ctx-heading">{name}</h3>
        <p className="type-body text-ctx-body">
          {formatDateTimeIst(b.scheduledFor, locale)}
        </p>
        <p className="type-body-sm text-ctx-muted">
          {t("amount", { amount: formatMoney(b.totalPaise) })} ·{" "}
          {t("code", { code: b.code })}
        </p>
        {holdsSeat ? (
          <p
            className="flex items-center gap-2 rounded-lg bg-gold/10 px-3 py-2 type-body-sm text-ctx-heading"
            data-testid="dropped-hold"
          >
            <TimerIcon aria-hidden="true" className="size-4 shrink-0" />
            {left > 0 ? t("holdLeft", { time: formatCountdown(left) }) : t("holdEnded")}
          </p>
        ) : null}
      </Card>

      {banner ? (
        <RefundNotice variant={banner} pujaSlug={b.pujaType.slug} bookingId={b.id} />
      ) : null}

      <p className="flex gap-2 type-body-sm text-ctx-muted">
        <ShieldCheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        {t("safe")}
      </p>

      <div role="status" aria-live="polite">
        {failedAgain !== null ? (
          <p className="rounded-lg border border-warning/40 bg-warning/10 p-4 type-body-sm text-warning-ink">
            {failedAgain
              ? t("failedWithReason", { reason: failedAgain })
              : t("closedAgain")}
          </p>
        ) : null}
        {problem ? (
          <p
            role="alert"
            className="rounded-lg border border-error/30 bg-error/10 p-4 type-body-sm text-error-ink"
          >
            {problem}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        {holdsSeat && left > 0 ? (
          <Button
            variant="primary-light"
            className="sm:flex-1"
            onClick={() => void retry()}
            loading={working}
            loadingLabel={t("working")}
          >
            {t("tryAgain", { amount: formatMoney(b.totalPaise) })}
          </Button>
        ) : null}
        <Button
          asChild
          variant={holdsSeat && left > 0 ? "secondary-light" : "primary-light"}
          className="sm:flex-1"
        >
          <Link href={`/pujas/${b.pujaType.slug}/book`}>
            {gone || !holdsSeat || left === 0 ? t("bookAgain") : t("changeTime")}
          </Link>
        </Button>
      </div>
      <p className="text-center type-body-sm text-ctx-muted">
        <Link href="/account/bookings" className="underline">
          {t("myBookings")}
        </Link>
      </p>
    </div>
  );
}
