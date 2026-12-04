import { useLocalSearchParams } from "expo-router";
import { Linking } from "react-native";
import { Body, Button, Card, ErrorState, H1, Loading, Screen } from "../../../components/ui";
import { errorMessage, useT } from "../../../hooks/use-customer";
import { useBooking } from "../../../hooks/use-booking";
import { useLiveTracking } from "../../../hooks/use-tracking";
import { ageLabel, mapsUrl } from "../../../lib/tracking";
import { canTrack } from "../../../lib/status";
import type { BookingDetail } from "../../../lib/types";

export default function TrackScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useT();
  const q = useBooking(String(id));
  if (q.loading && !q.data) return <Screen><Loading /></Screen>;
  if (!q.data) return <Screen><ErrorState message={errorMessage(t, q.error)} onRetry={q.reload} /></Screen>;
  return <Tracker booking={q.data} />;
}

/**
 * The map itself is not embedded: MapLibre RN is a native module that needs a development build and an on-device pass
 * (UNVERIFIED), so this screen shows ETA, distance, freshness and a one-tap "open in Maps". The data path (socket +
 * polling fallback) is the same one a map view would consume.
 */
function Tracker({ booking }: { booking: BookingDetail }) {
  const { t } = useT();
  const { state, live, stale, ageMs } = useLiveTracking(booking.id, booking.tracking);
  const arrived = booking.status === "pandit_arrived";
  const age = ageMs === null ? null : ageLabel(ageMs);
  return (
    <Screen>
      <H1>{t("live.tracking.title")}</H1>
      {!canTrack(booking.status) ? <Body muted>{t("m.track.notYet")}</Body> : null}
      {canTrack(booking.status) ? (
        <Card>
          <Body bold>{arrived ? t("live.tracking.arrived") : state.etaMinutes !== null ? t("live.tracking.eta", { minutes: state.etaMinutes }) : t("live.tracking.onTheWay")}</Body>
          {state.distanceKm ? <Body small muted>{t("live.tracking.distance", { km: state.distanceKm.toFixed(1) })}</Body> : null}
          {!state.point ? <Body small muted>{t("live.tracking.waiting")}</Body> : null}
          {age ? <Body small muted>{t(age.unit === "seconds" ? "live.tracking.updatedSeconds" : "live.tracking.updatedMinutes", age.unit === "seconds" ? { seconds: age.value } : { minutes: age.value })}</Body> : null}
          {stale ? <Body small>{t("live.tracking.stale")}</Body> : null}
          {!live ? <Body small muted>{t("m.track.offline")}</Body> : null}
        </Card>
      ) : null}
      {state.point ? <Button variant="secondary" title={t("m.track.openMaps")} onPress={() => void Linking.openURL(mapsUrl(state.point!))} /> : null}
    </Screen>
  );
}
