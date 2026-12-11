import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Linking, Text, View } from "react-native";
import { isApiError } from "@tredeva/shared";
import { Body, Button, Card, Chip, ErrorState, H2, Loading, Screen } from "../../../components/ui";
import { InfoPanel } from "../../../components/account-ui";
import { ScreenTitle, useAccountApi, useTA } from "../../../hooks/use-account";
import { errorMessage, useQuery } from "../../../hooks/use-customer";
import { formatCountdownMs, joinWindow } from "../../../lib/booking-account";
import { useDesign } from "../../../lib/design";
import { formatDateTimeIst } from "../../../lib/time";
import type { LiveInfo } from "../../../lib/types-account";
import { webLink as webUrl } from "../../../lib/web-link";

/**
 * Live video puja for an online booking. The join window, countdown, "blocked" and "closed" states and the recording
 * consent are native and match the web. The video room itself needs LiveKit, which is NOT installed in this app, so
 * "Join" opens the website's live page in the system browser (camera and microphone run there).
 */
export default function LiveScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const bookingId = String(id);
  const router = useRouter();
  const api = useAccountApi();
  const { t } = useTA();
  const q = useQuery(() => api.live.info(bookingId), [api, bookingId]);
  const title = <ScreenTitle title={t("liveVideo.title")} />;
  const back = <Button variant="secondary" title={t("liveVideo.backToBooking")} onPress={() => router.back()} />;

  if (q.loading && !q.data) return <Screen>{title}<Loading label={t("liveVideo.loading")} /></Screen>;
  if (!q.data) {
    const notOnline = isApiError(q.error) && q.error.code === "LIVE_NOT_ONLINE_BOOKING";
    return (
      <Screen>
        {title}
        {notOnline ? <Card><H2>{t("liveVideo.notOnline.title")}</H2><Body>{t("liveVideo.notOnline.body")}</Body>{back}</Card> : <ErrorState message={`${t("liveVideo.loadError")} ${errorMessage(t, q.error)}`} onRetry={q.reload} />}
      </Screen>
    );
  }
  return <Screen>{title}<Gate info={q.data} bookingId={bookingId} reload={q.reload} back={back} /></Screen>;
}

function Gate({ info, bookingId, reload, back }: { info: LiveInfo; bookingId: string; reload: () => void; back: React.ReactNode }) {
  const api = useAccountApi();
  const { t, locale } = useTA();
  const { c, f } = useDesign();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i); }, []);
  const win = joinWindow(info, now);
  const kind = win.kind;

  // Once the opening time has passed the server decides (canJoin follows the booking status and the clock): ask again
  // at once, then every 10 s while it still says no.
  useEffect(() => {
    if (kind !== "blocked") return;
    reload();
    const i = setInterval(reload, 10_000);
    return () => clearInterval(i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);

  const [consent, setConsent] = useState(info.recording.customerConsent);
  const [consentBusy, setConsentBusy] = useState(false);
  const [consentError, setConsentError] = useState<unknown>(null);
  const started = info.state === "live";
  async function changeConsent(next: boolean) {
    setConsentBusy(true);
    setConsentError(null);
    try {
      await api.live.setRecordingConsent(bookingId, next);
      setConsent(next);
    } catch (e) {
      setConsentError(e);
    } finally {
      setConsentBusy(false);
    }
  }

  if (win.kind === "closed") return <Card><H2>{t("liveVideo.closed.title")}</H2><Body>{t("liveVideo.closed.body")}</Body>{back}</Card>;
  if (win.kind === "not-open") {
    return (
      <Card>
        <H2>{t("liveVideo.notOpen.title")}</H2>
        <Body>{info.opensAt ? t("liveVideo.notOpen.body", { time: formatDateTimeIst(info.opensAt, locale) }) : t("liveVideo.notOpen.bodyNoTime")}</Body>
        <Text accessibilityRole="timer" accessibilityLabel={t("liveVideo.notOpen.timer")} style={{ fontFamily: f.bodyBold, fontSize: 40, color: c.action, fontVariant: ["tabular-nums"] }}>{formatCountdownMs(win.msUntilOpen)}</Text>
        <Body small muted>{t("liveVideo.notOpen.hint")}</Body>
        {back}
      </Card>
    );
  }
  if (win.kind === "blocked") return <Card><H2>{t("liveVideo.blocked.title")}</H2><Body>{t("liveVideo.blocked.body")}</Body>{back}</Card>;

  const joinLink = webUrl(locale, `/account/bookings/${bookingId}/live`);
  return (
    <View style={{ gap: 12 }}>
      <Card>
        <H2>{t("liveVideo.ready.title")}</H2>
        <Body small>{t("liveVideo.ready.body")}</Body>
        {info.recording.enabled ? (
          <View style={{ gap: 8 }}>
            <Body bold>{t("liveVideo.consent.title")}</Body>
            <Body small>{t("liveVideo.consent.labelCustomer")}</Body>
            <Chip title={consent ? t("ma.live.consentOn") : t("ma.live.consentOff")} selected={consent} disabled={consentBusy || started} onPress={() => void changeConsent(!consent)} />
            <Body small muted>{consent && info.recording.panditConsent ? t("liveVideo.consent.both") : consent ? t("liveVideo.consent.waitingOther") : t("liveVideo.consent.off")}</Body>
            {started ? <Body small muted>{t("liveVideo.consent.locked")}</Body> : null}
            {consentError ? <ErrorState message={errorMessage(t, consentError)} /> : null}
          </View>
        ) : null}
        {joinLink ? (
          <>
            <Button title={t("ma.live.joinWeb")} onPress={() => void Linking.openURL(joinLink)} />
            <Body small muted>{t("ma.live.inAppSoon")}</Body>
          </>
        ) : <InfoPanel tone="warning"><Body small>{t("ma.live.noWeb")}</Body></InfoPanel>}
      </Card>
      {back}
    </View>
  );
}
