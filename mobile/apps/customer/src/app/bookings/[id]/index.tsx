import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { spacing } from "@tredeva/shared";
import { Badge, Body, Button, Card, ErrorState, Field, H1, Loading, Row, Screen } from "../../../components/ui";
import { errorMessage, useApi, useQuery, useT } from "../../../hooks/use-customer";
import { useBooking } from "../../../hooks/use-booking";
import { pick } from "../../../lib/format";
import { formatBps, formatMoney } from "../../../lib/money";
import { canTrack, progressSteps, showsDoorOtp, STATUS_TONE } from "../../../lib/status";
import { formatDateTimeIst } from "../../../lib/time";
import { timelineRows } from "../../../lib/timeline";

export default function BookingDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const bookingId = String(id);
  const router = useRouter();
  const { t, locale } = useT();
  const q = useBooking(bookingId);
  const [cancelling, setCancelling] = useState(false);

  if (q.loading && !q.data) return <Screen><Loading label={t("booking.detail.loading")} /></Screen>;
  if (!q.data) return <Screen><ErrorState message={errorMessage(t, q.error) || t("booking.detail.loadError")} onRetry={q.reload} /></Screen>;
  const b = q.data;
  return (
    <Screen>
      <H1>{pick(locale, b.pujaType.nameEn, b.pujaType.nameHi)}</H1>
      <Row>
        <Badge title={t(`booking.status.${b.status}`)} tone={STATUS_TONE[b.status]} />
        <Body small muted>{t("booking.detail.code", { code: b.code })}</Body>
      </Row>
      {q.error ? <Body small muted>{t("booking.detail.stale")}</Body> : null}

      {b.status === "payment_pending" ? <Card><Body>{t("booking.detail.paymentPendingNote")}</Body></Card> : null}

      {b.doorOtp && showsDoorOtp(b.status) ? (
        <Card>
          <Body bold>{t("live.otp.title")}</Body>
          <Body style={{ fontSize: 34, letterSpacing: 8, fontWeight: "700" }}>{b.doorOtp}</Body>
          <Body small muted>{t("live.otp.hint")}</Body>
        </Card>
      ) : null}

      <Card>
        {progressSteps(b.status).map((s) => (
          <Body key={s.status} small bold={s.state === "current"} muted={s.state === "todo"}>
            {s.state === "done" ? "✓ " : s.state === "current" ? "● " : "○ "}
            {t(`booking.status.${s.status}`)}
          </Body>
        ))}
      </Card>

      <Row wrap>
        {canTrack(b.status) ? <Button title={t("m.detail.track")} onPress={() => router.push(`/bookings/${b.id}/track` as never)} /> : null}
        {b.chatOpen ? <Button variant="secondary" title={t("m.detail.chat")} onPress={() => router.push(`/bookings/${b.id}/chat` as never)} /> : null}
      </Row>

      <Card>
        <Body small muted>{t("booking.detail.when")}</Body>
        <Body>{formatDateTimeIst(b.scheduledFor, locale)}</Body>
        <Body small muted>{t("booking.detail.how")}</Body>
        <Body>{t(`booking.flow.mode.${b.mode}.title`)}</Body>
        {b.address ? (<><Body small muted>{t("booking.detail.where")}</Body><Body>{[b.address.line1, b.address.line2, b.address.city, b.address.pincode].filter(Boolean).join(", ")}</Body></>) : null}
        <Body small muted>{t("booking.detail.pandit")}</Body>
        <Body>{b.pandit ? t("booking.detail.panditName", { name: b.pandit.firstName }) : t("booking.detail.panditSoon")}</Body>
      </Card>

      <Card>
        <Body bold>{t("booking.detail.priceTitle")}</Body>
        {b.quote.lines.map((l) => (
          <Row key={l.code}><View style={{ flex: 1 }}><Body small>{pick(locale, l.labelEn, l.labelHi)}</Body></View><Body small>{formatMoney(l.amountPaise)}</Body></Row>
        ))}
        <Row><View style={{ flex: 1 }}><Body bold>{t("booking.quote.total")}</Body></View><Body bold>{formatMoney(b.quote.totalPaise)}</Body></Row>
        <Body small muted>{t("booking.quote.inclusiveGst", { gst: formatMoney(b.quote.gstPaise), taxable: formatMoney(b.quote.taxablePaise) })} ({formatBps(b.quote.gstBps)})</Body>
        {b.payment ? <Body small muted>{t("booking.detail.payment.status")}: {t(`booking.paymentStatus.${b.payment.status}`)}</Body> : null}
      </Card>

      {b.events.length ? (
        <Card>
          <Body bold>{t("booking.detail.timeline")}</Body>
          {timelineRows(b.events).map((r) => (
            <View key={r.key}>
              <Body small>{t(r.labelKey)}</Body>
              <Body small muted>{formatDateTimeIst(r.at, locale)}{r.reason ? ` · ${r.reason}` : ""}</Body>
            </View>
          ))}
        </Card>
      ) : null}

      {b.canCancel ? (
        cancelling ? <CancelPanel bookingId={b.id} code={b.code} onClose={() => setCancelling(false)} onDone={() => { setCancelling(false); q.reload(); }} /> : <Button variant="danger" title={t("booking.detail.cancel.button")} onPress={() => setCancelling(true)} />
      ) : null}
    </Screen>
  );
}

function CancelPanel({ bookingId, code, onClose, onDone }: { bookingId: string; code: string; onClose: () => void; onDone: () => void }) {
  const api = useApi();
  const { t } = useT();
  const preview = useQuery(() => api.bookings.cancelPreview(bookingId), [api, bookingId]);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const r = preview.data?.refundPreview;

  async function confirm() {
    setBusy(true);
    try {
      await api.bookings.cancel(bookingId, reason.trim() || "customer_request");
      onDone();
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }
  return (
    <Card style={{ gap: spacing.md }}>
      <Body bold>{t("booking.detail.cancel.title", { code })}</Body>
      <Body small muted>{t("booking.detail.cancel.description")}</Body>
      {preview.loading ? <Loading label={t("booking.detail.cancel.loadingPreview")} /> : null}
      {preview.error ? <ErrorState message={errorMessage(t, preview.error)} onRetry={preview.reload} /> : null}
      {r ? (
        <View>
          <Body bold>
            {r.capturedPaise === 0 ? t("booking.detail.cancel.nothingCharged") : r.amountPaise === 0 ? t("booking.detail.cancel.noRefund") : t("booking.detail.cancel.refundAmount", { amount: formatMoney(r.amountPaise) })}
          </Body>
          {r.amountPaise > 0 ? <Body small muted>{t("booking.detail.cancel.refundShare", { percent: formatBps(r.percentBps), paid: formatMoney(r.capturedPaise) })}</Body> : null}
          {r.requiresApproval ? <Body small muted>{t("booking.detail.cancel.needsApproval")}</Body> : null}
        </View>
      ) : null}
      <Field label={t("booking.detail.cancel.reasonLabel")} value={reason} onChangeText={setReason} maxLength={300} />
      {error ? <ErrorState message={errorMessage(t, error)} /> : null}
      <Row>
        <View style={{ flex: 1 }}><Button variant="secondary" title={t("booking.detail.cancel.keep")} onPress={onClose} /></View>
        <View style={{ flex: 1 }}><Button variant="danger" title={t("booking.detail.cancel.confirm")} busy={busy} disabled={!preview.data} onPress={() => void confirm()} /></View>
      </Row>
    </Card>
  );
}
