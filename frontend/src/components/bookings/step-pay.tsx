"use client";

import { LockIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect } from "react";
import { useIdentityErrorMessage } from "@/components/account/feedback";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import { CheckoutLoadError, loadRazorpay } from "@/lib/bookings/razorpay";
import { formatMoney } from "@/lib/bookings/money";
import { errorCode, type Quote } from "@/lib/api/bookings";
import { RefundNotice } from "./refund-notice";
import { isSlotError } from "./use-booking-flow";
import type { PaymentState } from "./use-payment";

/** Step 6: the total, a clear statement of what happens next, and the outcome of each attempt. */
export function StepPay({
  quote,
  state,
  pujaSlug,
  onChangeSlot,
}: {
  quote: Quote | null;
  state: PaymentState;
  pujaSlug: string;
  onChangeSlot: () => void;
}) {
  const t = useTranslations("booking.flow.pay");
  const describe = useIdentityErrorMessage();

  // Warm up Checkout as soon as this step shows (and only here), so the popup opens at once on Pay.
  // A failure is ignored here: the Pay click tries again and reports it.
  useEffect(() => {
    loadRazorpay().catch(() => undefined);
  }, []);

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="type-h2 text-ctx-heading">{t("title")}</h2>
        <p className="mt-2 type-body text-ctx-body">{t("lead")}</p>
      </div>

      {quote ? (
        <Card className="flex items-baseline justify-between gap-4">
          <span className="type-h3 text-ctx-heading">{t("amount")}</span>
          <span
            className="type-numeral text-3xl text-ctx-heading"
            data-testid="pay-total"
          >
            {formatMoney(quote.totalPaise)}
          </span>
        </Card>
      ) : null}

      <p className="flex gap-2 type-body-sm text-ctx-muted">
        <LockIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        {t("secure")}
      </p>

      <div role="status" aria-live="polite" className="flex flex-col gap-3">
        {state.status === "working" ? (
          <p className="type-body text-ctx-body">{t("working")}</p>
        ) : null}
        {state.status === "closed" ? (
          <p className="rounded-lg border border-warning/40 bg-warning/10 p-4 type-body-sm text-warning-ink">
            {state.failure ? t("failed", { reason: state.failure }) : t("closed")}
          </p>
        ) : null}
        {state.status === "confirming" ? (
          <Card
            variant="cream"
            className="flex flex-col gap-3"
            data-testid="pay-confirming"
          >
            <h3 className="type-h3 text-ctx-heading">{t("confirmingTitle")}</h3>
            <p className="type-body text-ctx-body">{t("confirmingBody")}</p>
            <Button asChild size="sm" variant="primary-light">
              <Link href={`/account/bookings/${state.bookingId}`}>
                {t("viewBooking")}
              </Link>
            </Button>
          </Card>
        ) : null}
      </div>

      {state.status === "refunded" ? (
        <RefundNotice
          variant="not-confirmed"
          pujaSlug={pujaSlug}
          bookingId={state.bookingId}
          data-testid="pay-refunded"
        />
      ) : null}

      {state.status === "not-configured" ? (
        <Card
          variant="cream"
          className="flex flex-col gap-2"
          data-testid="pay-not-configured"
        >
          <h3 className="type-h3 text-ctx-heading">{t("notConfiguredTitle")}</h3>
          <p className="type-body text-ctx-body">{t("notConfiguredBody")}</p>
        </Card>
      ) : null}

      {state.status === "error" ? (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-lg border border-error/30 bg-error/10 p-4 type-body-sm text-error-ink"
        >
          <p>
            {state.error instanceof CheckoutLoadError
              ? t("scriptFailed")
              : describe(state.error)}
          </p>
          {isSlotError(state.error) ? (
            <Button size="sm" variant="secondary-light" onClick={onChangeSlot}>
              {t("changeSlot")}
            </Button>
          ) : null}
          {errorCode(state.error) === "PUJA_NOT_BOOKABLE" ? (
            <Button asChild size="sm" variant="secondary-light">
              <Link href={`/pujas/${pujaSlug}`}>{t("backToPuja")}</Link>
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
