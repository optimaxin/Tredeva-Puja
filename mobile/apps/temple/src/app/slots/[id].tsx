import { useLocalSearchParams } from "expo-router";
import { useCallback } from "react";
import { View } from "react-native";
import { DateTime, EmptyState, ExportButton, LoadBoundary, PortalScreen } from "../../components/portal";
import { Body, Card, H1, Row, H2 } from "../../components/ui";
import { exportFilename, exportPath } from "../../lib/csv";
import { formatTimeIst, istDateKey } from "../../lib/time";
import { usePortal } from "../../state/portal";
import { useLoad } from "../../state/use-load";
import { pickName, useT } from "../../strings";

/** The confirmed attendees of a slot (names for the puja, nothing else). */
export default function Roster() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { tp, locale } = useT();
  const { api, me, caps } = usePortal();
  const load = useCallback(() => api.slots.roster(String(id)), [api, id]);
  const { state, reload } = useLoad(load);
  return (
    <PortalScreen>
      <H1>{tp("roster.title")}</H1>
      <Body muted>{tp("roster.lead")}</Body>
      <View style={{ height: 12 }} />
      {!caps.canExport ? <Body muted>{tp("roster.viewerNoExport")}</Body> : null}
      <LoadBoundary state={state} onRetry={reload}>
        {({ slot, attendees }) => {
          const day = istDateKey(new Date(slot.startsAt));
          return (
            <View>
              {caps.canExport ? <ExportButton label={tp("roster.export")} filename={exportFilename(me.temple.slug, "roster", { from: day, to: day })} fetchText={() => api.exportCsv(exportPath("roster", undefined, String(id)))} /> : null}
              <Card>
                <H2>{pickName(slot.pujaName, slot.pujaNameHi, locale)}</H2>
                <Body>
                  <DateTime iso={slot.startsAt} />
                  {` – ${formatTimeIst(slot.endsAt, locale)}`}
                </Body>
                <Body muted>{tp("roster.seats", { booked: slot.booked, capacity: slot.capacity })}</Body>
              </Card>
              {attendees.length === 0 ? (
                <EmptyState>{tp("roster.empty")}</EmptyState>
              ) : (
                attendees.map((a) => (
                  <Card key={a.reference}>
                    <Row label={tp("roster.colReference")} value={a.reference} />
                    <Row label={tp("roster.colName")} value={a.devoteeName ?? "–"} />
                    <Row label={tp("roster.colSankalp")} value={a.sankalpNames ?? "–"} />
                    <Row label={tp("roster.colMode")} value={tp(`roster.mode.${a.viewingMode}`)} />
                  </Card>
                ))
              )}
              <Body muted>{tp("roster.privacy")}</Body>
            </View>
          );
        }}
      </LoadBoundary>
    </PortalScreen>
  );
}
