"use client";

import { DownloadIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CallPanel } from "@/components/live/call-panel";
import { LiveBookingCard } from "@/components/live/live-booking-card";
import { showsLiveCard } from "@/lib/live/window";
import { ChatPanel } from "@/components/live/chat-panel";
import { ReviewPrompt } from "@/components/reviews/review-prompt";
import { SamagriKitCard } from "@/components/samagri/kit-card";
import { Link } from "@/i18n/navigation";
import {
  bookingsApi as defaultApi,
  type BookingDetail,
  type BookingsApi,
} from "@/lib/api/bookings";
import { customerConversationApi, type ConversationApi } from "@/lib/api/conversation";
import { saveBlob } from "@/lib/bookings/download";
import { formatMoney } from "@/lib/bookings/money";
import { isTerminalStatus } from "@/lib/bookings/status";
import { formatDateTimeIst } from "@/lib/bookings/time";
import { pickText } from "@/lib/catalog/format";
import { RefundNotice } from "./refund-notice";
import { BookingTimeline } from "./booking-timeline";
import { CancelDialog } from "./cancel-dialog";
import { QuoteLines } from "./quote-lines";
import { DoorOtpCard, showDoorOtp } from "./live/door-otp-card";
import { showTracking, TrackingPanel } from "./live/tracking-panel";
import { StatusBadge } from "./status-badge";
import { useBookingPoll } from "./use-booking-poll";

const OPEN_REFUND = new Set(["requested", "pending_approval", "approved", "processing"]);

/**
 * Which refund banner a booking needs: none unless it is closed (cancelled, failed or still
 * pending after a capture that could not confirm it) and a refund is on its way. A booking that
 * never reached `confirmed` was refunded because the payment could not confirm it.
 */
export function refundBannerFor(
  booking: BookingDetail,
): "not-confirmed" | "cancelled" | null {
  const closed = ["cancelled", "failed", "payment_pending"].includes(booking.status);
  if (!closed || !booking.refunds?.some((r) => OPEN_REFUND.has(r.status))) return null;
  const confirmed = booking.events.some((e) => e.toStatus === "confirmed");
  if (confirmed) return booking.status === "payment_pending" ? null : "cancelled";
  return "not-confirmed";
}

/** The chat is shown while open, and stays readable (closed) after a completed puja. */
export const showChat = (b: BookingDetail): boolean =>
  b.chatOpen || (b.pandit !== null && ["completed", "reviewed"].includes(b.status));

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[7rem_1fr] gap-3">
      <dt className="text-ctx-muted">{label}</dt>
      <dd className="min-w-0 [overflow-wrap:anywhere] text-ctx-heading">{children}</dd>
    </div>
  );
}

function PaymentCard({ booking }: { booking: BookingDetail }) {
  const t = useTranslations("booking.detail");
  const ts = useTranslations("booking");
  const locale = useLocale();
  const { payment, refunds } = booking;
  // Statuses come from the API, so an unknown one falls back to the raw value.
  const paymentLabel = (status: string) => {
    const key = `paymentStatus.${status}` as "paymentStatus.captured";
    return ts.has(key) ? ts(key) : status;
  };
  const refundLabel = (status: string) => {
    const key = `refundStatus.${status}` as "refundStatus.processed";
    return ts.has(key) ? ts(key) : status;
  };
  return (
    <Card className="flex flex-col gap-4">
      <h2 className="type-h3 text-ctx-heading">{t("payment.title")}</h2>
      {payment ? (
        <dl className="flex flex-col gap-2 type-body">
          <Row label={t("payment.status")}>{paymentLabel(payment.status)}</Row>
          {payment.method ? (
            <Row label={t("payment.method")}>{payment.method}</Row>
          ) : null}
          {payment.capturedAt ? (
            <Row label={t("payment.paidOn")}>
              {formatDateTimeIst(payment.capturedAt, locale)}
            </Row>
          ) : null}
        </dl>
      ) : (
        <p className="type-body-sm text-ctx-muted">{t("payment.none")}</p>
      )}
      {refunds.length > 0 ? (
        <div className="flex flex-col gap-2">
          <h3 className="type-label text-ctx-heading">{t("refunds.title")}</h3>
          <ul className="flex flex-col gap-2" data-testid="refund-list">
            {refunds.map((r) => (
              <li
                key={r.id}
                className="flex flex-wrap items-baseline justify-between gap-2 type-body"
              >
                <span>
                  {formatMoney(r.amountPaise)} · {refundLabel(r.status)}
                </span>
                <span className="type-body-sm text-ctx-muted">
                  {formatDateTimeIst(r.createdAt, locale)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Card>
  );
}

function Actions({
  booking,
  api,
  onChanged,
}: {
  booking: BookingDetail;
  api: Pick<BookingsApi, "invoice" | "cancelPreview" | "cancel">;
  onChanged: (booking: BookingDetail) => void;
}) {
  const t = useTranslations("booking.detail");
  const describe = useIdentityErrorMessage();
  const [cancelOpen, setCancelOpen] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function download() {
    setDownloading(true);
    setError(null);
    try {
      // The PDF needs the bearer token, so it is fetched as a blob, never opened as a plain link.
      const path =
        booking.invoiceUrl ?? `/bookings/${encodeURIComponent(booking.id)}/invoice`;
      saveBlob(await api.invoice(path), `invoice-${booking.code}.pdf`);
    } catch (e) {
      setError(`${t("invoice.failed")} ${describe(e)}`);
    } finally {
      setDownloading(false);
    }
  }

  if (!booking.invoiceAvailable && !booking.canCancel) return null;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-3 sm:flex-row">
        {booking.invoiceAvailable ? (
          <Button
            variant="secondary-light"
            onClick={download}
            loading={downloading}
            loadingLabel={t("invoice.downloading")}
          >
            <DownloadIcon aria-hidden="true" className="size-5" />
            {t("invoice.download")}
          </Button>
        ) : null}
        {booking.canCancel ? (
          <Button variant="secondary-light" onClick={() => setCancelOpen(true)}>
            {t("cancel.button")}
          </Button>
        ) : null}
      </div>
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      {booking.canCancel ? (
        <CancelDialog
          booking={booking}
          open={cancelOpen}
          onOpenChange={setCancelOpen}
          onCancelled={onChanged}
          api={api}
        />
      ) : null}
    </div>
  );
}

/** /account/bookings/[id]: status, timeline, payment, refunds, price breakdown and actions. */
export function BookingDetailView({
  id,
  api = defaultApi,
  conversationApi = customerConversationApi,
}: {
  id: string;
  api?: BookingsApi;
  conversationApi?: Pick<ConversationApi, "messages" | "send" | "callToken">;
}) {
  const t = useTranslations("booking.detail");
  const tm = useTranslations("booking.flow.mode");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const { state, reload, apply, stale } = useBookingPoll(id, api);

  if (state.status === "loading") return <ListSkeleton rows={3} label={t("loading")} />;
  if (state.status === "error") {
    return (
      <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
        {t("loadError")} {describe(state.error)}
      </ErrorNotice>
    );
  }
  const b = state.data;
  const live = !isTerminalStatus(b.status);
  const banner = refundBannerFor(b);
  const name = pickText(b.pujaType.nameEn, b.pujaType.nameHi, locale);

  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/account/bookings"
        className="inline-flex min-h-11 items-center type-body-sm text-ctx-muted hover:text-ctx-heading"
      >
        ← {t("back")}
      </Link>

      <Card className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="type-h2 [overflow-wrap:anywhere] text-ctx-heading">{name}</h2>
            <p className="type-body-sm text-ctx-muted">{t("code", { code: b.code })}</p>
          </div>
          <StatusBadge status={b.status} />
        </div>
        {live ? (
          <p
            role="status"
            className="type-body-sm text-ctx-muted"
            data-testid="live-note"
          >
            {stale ? t("stale") : t("autoUpdates")}
          </p>
        ) : null}
        {banner ? (
          <RefundNotice
            variant={banner}
            pujaSlug={banner === "not-confirmed" ? b.pujaType.slug : undefined}
          />
        ) : null}
        {b.status === "payment_pending" && !banner ? (
          <p className="rounded-lg border border-warning/40 bg-warning/10 p-3 type-body-sm text-warning-ink">
            {t("paymentPendingNote")}
          </p>
        ) : null}
        <dl className="flex flex-col gap-2 type-body">
          <Row label={t("when")}>{formatDateTimeIst(b.scheduledFor, locale)}</Row>
          <Row label={t("how")}>
            {tm(`${b.mode}.title`)}
            {b.mode === "offline" ? ` · ${tm(`${b.tier}.title`)}` : ""}
          </Row>
          {b.address ? (
            <Row label={t("where")}>
              {b.address.line1}
              {b.address.line2 ? `, ${b.address.line2}` : ""}, {b.address.city},{" "}
              {b.address.state} {b.address.pincode}
            </Row>
          ) : null}
          {b.familyMember ? (
            <Row label={t("familyMember")}>{b.familyMember.name}</Row>
          ) : null}
          {b.sankalpName ? <Row label={t("sankalp")}>{b.sankalpName}</Row> : null}
          {b.gotra ? <Row label={t("gotra")}>{b.gotra}</Row> : null}
          <Row label={t("language")}>
            {t.has(`languages.${b.language}` as "languages.hi")
              ? t(`languages.${b.language}` as "languages.hi")
              : b.language}
          </Row>
          {b.notes ? <Row label={t("notes")}>{b.notes}</Row> : null}
          <Row label={t("pandit")}>
            {b.pandit ? t("panditName", { name: b.pandit.firstName }) : t("panditSoon")}
          </Row>
        </dl>
        <Actions booking={b} api={api} onChanged={apply} />
      </Card>

      <ReviewPrompt booking={b} />
      {b.samagriKit ? <SamagriKitCard kit={b.samagriKit} /> : null}
      {showDoorOtp(b.status, b.doorOtp) ? <DoorOtpCard otp={b.doorOtp!} /> : null}
      {showTracking(b.status, b.tracking) ? (
        <TrackingPanel bookingId={b.id} status={b.status} tracking={b.tracking} />
      ) : null}
      {showChat(b) ? (
        <ChatPanel
          bookingId={b.id}
          api={conversationApi}
          chatOpen={b.chatOpen}
          partyName={b.pandit?.firstName ?? t("panditFallback")}
        />
      ) : null}
      {b.callAvailable ? (
        <CallPanel
          bookingId={b.id}
          api={conversationApi}
          partyName={b.pandit?.firstName ?? t("panditFallback")}
        />
      ) : null}
      {showsLiveCard({ mode: b.mode, status: b.status }) ? (
        <LiveBookingCard role="customer" bookingId={b.id} />
      ) : null}

      <Card className="flex flex-col gap-4">
        <h2 className="type-h3 text-ctx-heading">{t("timeline")}</h2>
        <BookingTimeline events={b.events} />
      </Card>

      <PaymentCard booking={b} />

      <Card className="flex flex-col gap-4">
        <h2 className="type-h3 text-ctx-heading">{t("priceTitle")}</h2>
        <QuoteLines quote={b.quote} />
      </Card>
    </div>
  );
}
