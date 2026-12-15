import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Linking, Text, View } from "react-native";
import { Badge, Body, Button, Card, ErrorState, Field, H1, H2, Loading, Row, Screen } from "../../../components/ui";
import { ConfirmPanel, Fact, InfoPanel } from "../../../components/account-ui";
import { ScreenTitle, useAccountApi, useTA } from "../../../hooks/use-account";
import { errorMessage, useApi, useQuery } from "../../../hooks/use-customer";
import { useBooking } from "../../../hooks/use-booking";
import { cancelReasonValid, refundBannerFor, reviewPromptFor, showChat, showDoorOtp, showsLiveCard, showTracking, timelineLabelKey, timelineOldestFirst } from "../../../lib/booking-account";
import { pick } from "../../../lib/format";
import { formatBps, formatMoney } from "../../../lib/money";
import { BOOKING_STATUSES, canTrack, isTerminalStatus, STATUS_TONE } from "../../../lib/status";
import { formatDateTimeIst } from "../../../lib/time";
import { CANCEL_REASON_MAX, type BookingSamagriKit } from "../../../lib/types-account";
import type { BookingDetail } from "../../../lib/types";
import { space, useDesign } from "../../../lib/design";
import { webLink as webUrl } from "../../../lib/web-link";

/** Booking detail, parity with the web BookingDetailView: status, refund banner, facts, actions, review, kit, door OTP,
 *  tracking, chat, call, live video, timeline, payment + refunds and the itemised price. */
export default function BookingDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const bookingId = String(id);
  const router = useRouter();
  const { t, locale } = useTA();
  const { c, f } = useDesign();
  const q = useBooking(bookingId);
  const [cancelling, setCancelling] = useState(false);
  const [mountedAt] = useState(() => new Date());
  const title = <ScreenTitle title={t("booking.detail.title")} />;

  if (q.loading && !q.data) return <Screen>{title}<Loading label={t("booking.detail.loading")} /></Screen>;
  if (!q.data) return <Screen>{title}<ErrorState message={`${t("booking.detail.loadError")} ${errorMessage(t, q.error)}`} onRetry={q.reload} /></Screen>;
  const b = q.data as BookingDetail & { samagriKit?: BookingSamagriKit };
  const live = !isTerminalStatus(b.status);
  const banner = refundBannerFor(b);
  const prompt = reviewPromptFor(b, mountedAt);
  const partyName = b.pandit?.firstName ?? t("booking.detail.panditFallback");
  const known = BOOKING_STATUSES as readonly string[];
  const web = webUrl(locale, `/account/bookings/${b.id}`);
  const langKey = `booking.detail.languages.${b.language}`;
  const langText = t(langKey) === langKey ? b.language : t(langKey);
  const label = (s: string, k: string) => { const key = `booking.${k}.${s}`; const v = t(key); return v === key ? s : v; };

  return (
    <Screen>
      {title}
      <Card>
        <Row wrap>
          <View style={{ flex: 1 }}>
            <H1>{pick(locale, b.pujaType.nameEn, b.pujaType.nameHi)}</H1>
            <Body small muted>{t("booking.detail.code", { code: b.code })}</Body>
          </View>
          <Badge title={known.includes(b.status) ? t(`booking.status.${b.status}`) : b.status} tone={STATUS_TONE[b.status] ?? "neutral"} />
        </Row>
        {live ? <Body small muted>{q.error ? t("booking.detail.stale") : t("booking.detail.autoUpdates")}</Body> : null}
        {banner ? (
          <InfoPanel>
            <Body small>{banner === "not-confirmed" ? t("booking.refundNotice.notConfirmed") : t("booking.refundNotice.cancelled")}</Body>
            {banner === "not-confirmed" ? <Button variant="secondary" title={t("booking.refundNotice.backToPuja")} onPress={() => router.push(`/pujas/${b.pujaType.slug}` as never)} /> : null}
          </InfoPanel>
        ) : null}
        {b.status === "payment_pending" && !banner ? <InfoPanel tone="warning"><Body small>{t("booking.detail.paymentPendingNote")}</Body></InfoPanel> : null}

        <Fact label={t("booking.detail.when")}>{formatDateTimeIst(b.scheduledFor, locale)}</Fact>
        <Fact label={t("booking.detail.how")}>{`${t(`booking.flow.mode.${b.mode}.title`)}${b.mode === "offline" ? ` · ${t(`booking.flow.mode.${b.tier}.title`)}` : ""}`}</Fact>
        {b.address ? <Fact label={t("booking.detail.where")}>{`${b.address.line1}${b.address.line2 ? `, ${b.address.line2}` : ""}, ${b.address.city}, ${b.address.state} ${b.address.pincode}`}</Fact> : null}
        {b.familyMember ? <Fact label={t("booking.detail.familyMember")}>{b.familyMember.name}</Fact> : null}
        {b.sankalpName ? <Fact label={t("booking.detail.sankalp")}>{b.sankalpName}</Fact> : null}
        {b.gotra ? <Fact label={t("booking.detail.gotra")}>{b.gotra}</Fact> : null}
        <Fact label={t("booking.detail.language")}>{langText}</Fact>
        {b.notes ? <Fact label={t("booking.detail.notes")}>{b.notes}</Fact> : null}
        <Fact label={t("booking.detail.pandit")}>{b.pandit ? t("booking.detail.panditName", { name: b.pandit.firstName }) : t("booking.detail.panditSoon")}</Fact>

        {b.invoiceAvailable ? (
          web ? <Button variant="secondary" title={t("ma.detail.invoiceWeb")} onPress={() => void Linking.openURL(web)} /> : <Body small muted>{t("ma.detail.invoiceNoWeb")}</Body>
        ) : null}
        {b.canCancel ? (
          cancelling
            ? null
            : <Button variant="secondary" title={t("booking.detail.cancel.button")} onPress={() => setCancelling(true)} />
        ) : null}
      </Card>
      {b.canCancel && cancelling ? <CancelPanel bookingId={b.id} code={b.code} onClose={() => setCancelling(false)} onDone={() => { setCancelling(false); q.reload(); }} /> : null}

      {prompt !== "none" ? (
        <Card>
          <H2>{t(`reviews.prompt.${prompt}.title`)}</H2>
          <Body>{t(`reviews.prompt.${prompt}.body`)}</Body>
          {prompt !== "closed" ? <Button variant={prompt === "write" ? "primary" : "secondary"} title={t(`reviews.prompt.${prompt}.cta`)} onPress={() => router.push(`/bookings/${b.id}/review` as never)} /> : null}
        </Card>
      ) : null}

      {b.samagriKit ? (
        <Card>
          <Row wrap>
            <View style={{ flex: 1 }}><H2>{t("samagriKit.title")}</H2></View>
            <Badge title={t(`samagriKit.status.${b.samagriKit.status}`)} tone={b.samagriKit.status === "collected" ? "success" : "warning"} />
          </Row>
          <Body>{pick(locale, b.samagriKit.nameEn, b.samagriKit.nameHi)} · {b.samagriKit.status === "collected" ? t("samagriKit.collectedBody") : t("samagriKit.pendingBody")}</Body>
          {b.samagriKit.items.length > 0 ? (
            <View style={{ gap: 2 }}>
              <Body small muted>{t("samagriKit.items")}</Body>
              {b.samagriKit.items.map((i, n) => (
                <Row key={`${i.nameEn}-${n}`}><View style={{ flex: 1 }}><Body small>{pick(locale, i.nameEn, i.nameHi)}</Body></View><Body small muted>{i.qty} {i.unit}</Body></Row>
              ))}
            </View>
          ) : null}
        </Card>
      ) : null}

      {showDoorOtp(b.status, b.doorOtp) ? (
        <Card>
          <H2>{t("live.otp.title")}</H2>
          <Text accessibilityLabel={t("live.otp.codeLabel", { digits: b.doorOtp!.split("").join(" ") })} style={{ fontFamily: f.bodyBold, fontSize: 36, letterSpacing: 10, color: c.text }}>{b.doorOtp}</Text>
          <Body small>{t("live.otp.hint")}</Body>
          <Body small muted>{t("live.otp.privacy")}</Body>
        </Card>
      ) : null}

      {showTracking(b.status, b.tracking) && canTrack(b.status) ? (
        <Card>
          <H2>{t("live.tracking.title")}</H2>
          <Button title={t("m.detail.track")} onPress={() => router.push(`/bookings/${b.id}/track` as never)} />
        </Card>
      ) : null}

      {showChat(b) ? (
        <Card>
          <H2>{t("live.chat.title", { name: partyName })}</H2>
          {!b.chatOpen ? <Body small muted>{t("ma.detail.chatClosedRead")}</Body> : null}
          <Button variant={b.chatOpen ? "primary" : "secondary"} title={t("m.detail.chat")} onPress={() => router.push(`/bookings/${b.id}/chat` as never)} />
        </Card>
      ) : null}

      {b.callAvailable ? (
        <Card>
          <H2>{t("live.call.title")}</H2>
          <Body small>{t("live.call.hint")}</Body>
          <Body small muted>{t("ma.detail.callWeb")}</Body>
          {web ? <Button variant="secondary" title={t("ma.detail.openWeb")} onPress={() => void Linking.openURL(web)} /> : null}
        </Card>
      ) : null}

      {showsLiveCard({ mode: b.mode, status: b.status }) ? <LiveCard bookingId={b.id} /> : null}

      <Card>
        <H2>{t("booking.detail.timeline")}</H2>
        {b.events.length === 0 ? <Body small muted>{t("booking.detail.noEvents")}</Body> : timelineOldestFirst(b.events).map((e, i, all) => {
          const key = timelineLabelKey(e, known);
          const last = i === all.length - 1;
          return (
            <View key={`${e.at}-${e.event}-${i}`} accessibilityState={{ selected: last }} style={{ flexDirection: "row", gap: space.md }}>
              <View style={{ alignItems: "center" }}>
                <View style={{ width: 12, height: 12, borderRadius: 6, marginTop: 6, backgroundColor: last ? c.gold : c.line }} />
                {!last ? <View style={{ flex: 1, width: 1, backgroundColor: c.line }} /> : null}
              </View>
              <View style={{ flex: 1, paddingBottom: space.md }}>
                <Body bold={last}>{key ? t(key) : e.toStatus}</Body>
                <Body small muted>{formatDateTimeIst(e.at, locale)}</Body>
                {e.reason ? <Body small>{e.reason}</Body> : null}
              </View>
            </View>
          );
        })}
      </Card>

      <Card>
        <H2>{t("booking.detail.payment.title")}</H2>
        {b.payment ? (
          <>
            <Fact label={t("booking.detail.payment.status")}>{label(b.payment.status, "paymentStatus")}</Fact>
            {b.payment.method ? <Fact label={t("booking.detail.payment.method")}>{b.payment.method}</Fact> : null}
            {b.payment.capturedAt ? <Fact label={t("booking.detail.payment.paidOn")}>{formatDateTimeIst(b.payment.capturedAt, locale)}</Fact> : null}
          </>
        ) : <Body small muted>{t("booking.detail.payment.none")}</Body>}
        {b.refunds.length > 0 ? (
          <View style={{ gap: space.xs }}>
            <Body bold>{t("booking.detail.refunds.title")}</Body>
            {b.refunds.map((r) => (
              <Row key={r.id}>
                <View style={{ flex: 1 }}><Body small>{formatMoney(r.amountPaise)} · {label(r.status, "refundStatus")}</Body></View>
                <Body small muted>{formatDateTimeIst(r.createdAt, locale)}</Body>
              </Row>
            ))}
          </View>
        ) : null}
      </Card>

      <Card>
        <H2>{t("booking.detail.priceTitle")}</H2>
        {b.quote.lines.map((l) => (
          <Row key={l.code}><View style={{ flex: 1 }}><Body>{pick(locale, l.labelEn, l.labelHi)}</Body></View><Body>{formatMoney(l.amountPaise)}</Body></Row>
        ))}
        <Row><View style={{ flex: 1 }}><Body small>{t("booking.quote.beforeGst")}</Body></View><Body small>{formatMoney(b.quote.taxablePaise)}</Body></Row>
        <Row><View style={{ flex: 1 }}><Body small>{t("booking.quote.gst", { percent: String(b.quote.gstBps / 100) })}</Body></View><Body small>{formatMoney(b.quote.gstPaise)}</Body></Row>
        <Row><View style={{ flex: 1 }}><Body bold>{t("booking.quote.total")}</Body></View><Body bold>{formatMoney(b.quote.totalPaise)}</Body></Row>
      </Card>
    </Screen>
  );
}

/** Cancel: the refund the policy gives right now (cancel-preview) is shown first, a reason is required (max 500). */
function CancelPanel({ bookingId, code, onClose, onDone }: { bookingId: string; code: string; onClose: () => void; onDone: () => void }) {
  const api = useApi();
  const { t } = useTA();
  const preview = useQuery(() => api.bookings.cancelPreview(bookingId), [api, bookingId]);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [confirming, setConfirming] = useState(false);
  const r = preview.data?.refundPreview;
  const canCancel = preview.data?.canCancel === true;

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await api.bookings.cancel(bookingId, reason.trim());
      onDone();
    } catch (e) {
      setError(e);
      setBusy(false);
      setConfirming(false);
    }
  }
  return (
    <Card style={{ gap: space.md }}>
      <H2>{t("booking.detail.cancel.title", { code })}</H2>
      <Body small muted>{t("booking.detail.cancel.description")}</Body>
      <Body bold>{t("booking.detail.cancel.previewTitle")}</Body>
      {preview.loading ? <Loading label={t("booking.detail.cancel.loadingPreview")} /> : null}
      {preview.error ? <ErrorState message={errorMessage(t, preview.error)} onRetry={preview.reload} /> : null}
      {preview.data && !canCancel ? <Body>{t("identityErrors.NOT_CANCELLABLE")}</Body> : null}
      {r && canCancel ? (
        <View style={{ gap: 2 }}>
          {r.capturedPaise <= 0 ? <Body>{t("booking.detail.cancel.nothingCharged")}</Body> : r.amountPaise <= 0 ? <Body>{t("booking.detail.cancel.noRefund")}</Body> : (
            <>
              <Body bold>{t("booking.detail.cancel.refundAmount", { amount: formatMoney(r.amountPaise) })}</Body>
              <Body small muted>{t("booking.detail.cancel.refundShare", { percent: formatBps(r.percentBps), paid: formatMoney(r.capturedPaise) })}</Body>
              {r.requiresApproval ? <Body small muted>{t("booking.detail.cancel.needsApproval")}</Body> : null}
              <Body small muted>{t("booking.detail.cancel.refundWhere")}</Body>
            </>
          )}
        </View>
      ) : null}
      <Field label={`${t("booking.detail.cancel.reasonLabel")} *`} value={reason} onChangeText={setReason} maxLength={CANCEL_REASON_MAX} multiline />
      <Body small muted>{t("booking.detail.cancel.reasonHint")}</Body>
      {error ? <ErrorState message={errorMessage(t, error)} /> : null}
      {confirming ? (
        <ConfirmPanel question={t("booking.detail.cancel.title", { code })} confirmTitle={busy ? t("booking.detail.cancel.cancelling") : t("booking.detail.cancel.confirm")} keepTitle={t("booking.detail.cancel.keep")} busy={busy} onConfirm={() => void confirm()} onKeep={() => setConfirming(false)} />
      ) : (
        <>
          <Button variant="danger" title={t("booking.detail.cancel.confirm")} disabled={!canCancel || !cancelReasonValid(reason)} reason={!cancelReasonValid(reason) ? t("booking.detail.cancel.reasonLabel") : undefined} onPress={() => setConfirming(true)} />
          <Button variant="secondary" title={t("booking.detail.cancel.keep")} onPress={onClose} />
        </>
      )}
    </Card>
  );
}

/** "Join the live video puja" card for an online booking, plus the recording download once ready (web LiveBookingCard). */
function LiveCard({ bookingId }: { bookingId: string }) {
  const api = useAccountApi();
  const router = useRouter();
  const { t, locale } = useTA();
  const info = useQuery(() => api.live.info(bookingId), [api, bookingId]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [, setTick] = useState(0);
  useEffect(() => { const i = setInterval(() => setTick((n) => n + 1), 60_000); return () => clearInterval(i); }, []);
  // Quiet when the server says this booking has no live session (404, not online, not configured).
  const d = info.data;
  if (!d) return null;
  const over = d.state === "ended" || d.state === "failed";
  const recordingReady = d.recording.state === "ready";
  if (over && !recordingReady) return null;

  async function download() {
    setBusy(true);
    setError(null);
    try {
      const r = await api.live.recording(bookingId);
      await Linking.openURL(r.url);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <H2>{t("liveVideo.card.title")}</H2>
      {!over ? (
        <>
          <Body>{d.canJoin ? t("liveVideo.card.open") : d.opensAt ? t("liveVideo.card.opensAt", { time: formatDateTimeIst(d.opensAt, locale) }) : t("liveVideo.card.later")}</Body>
          <Button title={d.canJoin ? t("liveVideo.card.join") : t("liveVideo.card.details")} onPress={() => router.push(`/bookings/${bookingId}/live` as never)} />
        </>
      ) : null}
      {recordingReady ? (
        <>
          <Body small>{t("liveVideo.card.recordingReady")}</Body>
          {error ? <ErrorState message={errorMessage(t, error)} /> : null}
          <Button variant="secondary" title={busy ? t("liveVideo.card.preparing") : t("liveVideo.card.download")} busy={busy} onPress={() => void download()} />
        </>
      ) : null}
    </Card>
  );
}
