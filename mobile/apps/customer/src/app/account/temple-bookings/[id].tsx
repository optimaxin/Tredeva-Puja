import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Linking, View } from "react-native";
import { Badge, Body, Button, Card, ErrorState, H1, H2, Loading, Row, Screen } from "../../../components/ui";
import { InfoPanel } from "../../../components/account-ui";
import { ScreenTitle, useAccountApi, useTA } from "../../../hooks/use-account";
import { errorMessage, useQuery } from "../../../hooks/use-customer";
import { embeddableStreamUrl, readNames, safeRecordingUrl, streamPhase } from "../../../lib/booking-account";
import { pick } from "../../../lib/format";
import { formatMoney } from "../../../lib/money";
import { formatDateTimeIst } from "../../../lib/time";
import { TEMPLE_BOOKING_TONE } from "./index";

/** How often the page re-reads a live booking while its stream link has not appeared yet (web: 60 s). */
const STREAM_POLL_MS = 60_000;

/** One temple puja booking and, only when the API sends a link, the stream (opened in the system player/browser). */
export default function TempleBookingDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const api = useAccountApi();
  const { t, locale } = useTA();
  const q = useQuery(() => api.templeBookings.get(String(id)), [api, id]);
  const [now, setNow] = useState(() => new Date());
  const b = q.data;
  const phase = b ? streamPhase(b, now) : "not-live";
  const waitingForLink = !!b && !b.streamUrl && (phase === "waiting" || phase === "open");
  useEffect(() => {
    if (!b) return;
    const tick = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(tick);
  }, [b]);
  useEffect(() => {
    if (!waitingForLink) return;
    const poll = setInterval(q.reload, STREAM_POLL_MS);
    return () => clearInterval(poll);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waitingForLink]);

  const title = <ScreenTitle title={t("temples.myBooking.pageTitle")} />;
  if (q.loading && !q.data) return <Screen>{title}<Loading label={t("temples.myBooking.loading")} /></Screen>;
  if (!b) return <Screen>{title}<ErrorState message={`${t("temples.myBooking.loadError")} ${errorMessage(t, q.error)}`} onRetry={q.reload} /></Screen>;
  const names = readNames(b.sankalpNames);
  const stream = embeddableStreamUrl(b.streamUrl);
  const recording = b.viewingMode === "recording" && b.status === "confirmed" ? safeRecordingUrl(b.recordingUrl) : null;
  return (
    <Screen>
      {title}
      <Card>
        <Row wrap>
          <View style={{ flex: 1 }}>
            <H1>{pick(locale, b.puja.name, b.puja.nameHi)}</H1>
            <Body small muted>{t("temples.myBooking.reference", { reference: b.reference })}</Body>
          </View>
          <Badge title={t(`temples.bookingStatus.${b.status}`)} tone={TEMPLE_BOOKING_TONE[b.status] ?? "neutral"} />
        </Row>
        <Body small muted>{t("temples.myBooking.temple")}</Body>
        <Body>{pick(locale, b.temple.name, b.temple.nameHi)}, {b.temple.city}</Body>
        <Body small muted>{t("temples.myBooking.when")}</Body>
        <Body>{formatDateTimeIst(b.slot.startsAt, locale)}</Body>
        <Body small muted>{t("temples.myBooking.mode")}</Body>
        <Body>{t(`temples.modes.${b.viewingMode}`)}</Body>
        {names.length > 0 ? (<><Body small muted>{t("temples.myBooking.names")}</Body><Body>{names.join(", ")}</Body></>) : null}
        <Row><View style={{ flex: 1 }}><Body muted>{t("temples.myBooking.price")}</Body></View><Body bold>{formatMoney(b.pricePaise)}</Body></Row>
        {b.status === "confirmed" && b.viewingMode === "in_person" ? <Body small>{t("temples.myBooking.inPersonNote")}</Body> : null}
        {b.status === "held" ? <Body small>{t("temples.myBooking.heldNote")}</Body> : null}
        {b.status === "refunded" || b.status === "cancelled" ? <Body small muted>{t("temples.myBooking.closedNote")}</Body> : null}
      </Card>

      {phase !== "not-live" ? (
        stream ? (
          <Card>
            <H2>{t("temples.stream.title")}</H2>
            <Button title={t("ma.stream.open")} onPress={() => void Linking.openURL(stream)} />
            <Body small muted>{t("temples.stream.privacy")}</Body>
          </Card>
        ) : (
          <InfoPanel>
            <Body bold>{phase === "ended" ? t("temples.stream.endedTitle") : t("temples.stream.waitingTitle")}</Body>
            <Body small>{phase === "ended" ? t("temples.stream.endedBody") : phase === "waiting" ? t("temples.stream.waitingBody", { when: formatDateTimeIst(b.slot.startsAt, locale) }) : t("temples.stream.openNoLink")}</Body>
          </InfoPanel>
        )
      ) : null}
      {b.viewingMode === "recording" && b.status === "confirmed" ? (
        <Card>
          <H2>{t("temples.stream.recordingTitle")}</H2>
          {recording ? <Button title={t("ma.stream.watch")} onPress={() => void Linking.openURL(recording)} /> : <Body small muted>{t("temples.stream.recordingPending")}</Body>}
        </Card>
      ) : null}
    </Screen>
  );
}
