"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";

/**
 * A calm notice that money is on its way back. `not-confirmed`: the payment could not confirm the
 * booking (amount mismatch, late capture, duplicate, slot lost), so the customer can book again.
 * `cancelled`: an ordinary cancellation whose refund is still open.
 */
export function RefundNotice({
  variant,
  pujaSlug,
  bookingId,
  "data-testid": testId = "refund-notice",
}: {
  variant: "not-confirmed" | "cancelled";
  /** With a slug, a button leads back to the puja so the customer can book again. */
  pujaSlug?: string;
  /** With an id, a link leads to the booking detail (leave out on the detail page itself). */
  bookingId?: string;
  "data-testid"?: string;
}) {
  const t = useTranslations("booking.refundNotice");
  return (
    <div
      role="status"
      data-testid={testId}
      className="flex flex-col gap-3 rounded-lg border border-info/30 bg-info/10 p-4 type-body-sm text-ctx-body"
    >
      <p>{variant === "not-confirmed" ? t("notConfirmed") : t("cancelled")}</p>
      {pujaSlug || bookingId ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          {pujaSlug ? (
            <Button asChild size="sm" variant="primary-light">
              <Link href={`/pujas/${pujaSlug}`}>{t("backToPuja")}</Link>
            </Button>
          ) : null}
          {bookingId ? (
            <Link
              href={`/account/bookings/${bookingId}`}
              className="inline-flex min-h-11 items-center underline"
            >
              {t("viewBooking")}
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
