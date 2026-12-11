import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { spacing } from "@tredeva/shared";
import { useTheme } from "@tredeva/app-kit";
import { DateRangePicker, DateTime, EmptyState, ExportButton, LoadBoundary, LoadMore, PortalScreen, StatusBadge } from "../../components/portal";
import { BigButton, Body, Card, ChoiceField, Field, H1, Row } from "../../components/ui";
import { exportFilename, exportPath } from "../../lib/csv";
import { formatMoney } from "../../lib/money";
import { DEFAULT_PRESET, rangeForPreset, rangeProblem } from "../../lib/range";
import type { DateRange, PortalBookingRow, TempleBookingStatus } from "../../lib/types";
import { usePortal } from "../../state/portal";
import { useLoad, usePaged } from "../../state/use-load";
import { pickName, useT } from "../../strings";

const STATUSES: TempleBookingStatus[] = ["confirmed", "held", "cancelled", "refunded", "expired"];

function BookingCard({ row }: { row: PortalBookingRow }) {
  const { tp, locale } = useT();
  const theme = useTheme();
  return (
    <Card>
      <Text style={{ color: theme.text, fontSize: 17, fontWeight: "700", marginBottom: spacing.xs }}>{row.reference}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        <StatusBadge group="bookingStatus" value={row.status} />
        <StatusBadge group="transferStatus" value={row.transferStatus} />
      </View>
      <Text style={{ color: theme.text, fontSize: 16, marginBottom: spacing.sm }}>{`${pickName(row.pujaName, row.pujaNameHi, locale)} · ${tp(`bookings.mode.${row.viewingMode}`)}`}</Text>
      <Row label={tp("bookings.slot")} value={<Text style={{ color: theme.text, fontSize: 16 }}><DateTime iso={row.slotStartsAt} /></Text>} />
      <Row label={tp("bookings.devotee")} value={row.devoteeName} />
      <Row label={tp("bookings.sankalp")} value={row.sankalpNames} />
      <Row label={tp("bookings.price")} value={formatMoney(row.pricePaise)} />
      <Row label={tp("bookings.commission")} value={formatMoney(row.commissionPaise)} />
      <Row label={tp("bookings.net")} value={formatMoney(row.netPaise)} />
    </Card>
  );
}

/** Temple puja bookings, filterable, with CSV export for managers and owners. */
export default function Bookings() {
  const { tp, locale } = useT();
  const { api, me, caps } = usePortal();
  const [range, setRange] = useState<DateRange>(() => rangeForPreset(DEFAULT_PRESET));
  const [status, setStatus] = useState<TempleBookingStatus | "">("");
  const [pujaId, setPujaId] = useState("");
  const [qDraft, setQDraft] = useState("");
  const [q, setQ] = useState("");
  const valid = rangeProblem(range) === null;
  const pujas = useLoad(useCallback(() => api.pujas.list(), [api]));
  const fetchPage = useCallback(
    (cursor: string | null) => (valid ? api.bookings.list({ status, pujaId: pujaId || undefined, from: range.from, to: range.to, q, cursor }) : Promise.resolve({ items: [], nextCursor: null })),
    [api, status, pujaId, range, q, valid],
  );
  const list = usePaged(fetchPage);
  const pujaItems = pujas.state.status === "ready" ? pujas.state.data.items : [];
  return (
    <PortalScreen>
      <H1>{tp("bookings.title")}</H1>
      <Body muted>{tp("bookings.lead")}</Body>
      <View style={{ height: 12 }} />
      {caps.canExport && valid ? <ExportButton label={tp("bookings.export")} filename={exportFilename(me.temple.slug, "bookings", range)} fetchText={() => api.exportCsv(exportPath("bookings", range))} /> : null}
      <DateRangePicker value={range} onChange={setRange} />
      <ChoiceField label={tp("bookings.status")} value={status} onChange={setStatus} options={[{ value: "", label: tp("bookings.any") }, ...STATUSES.map((s) => ({ value: s, label: tp(`bookings.statusName.${s}`) }))]} />
      <ChoiceField label={tp("bookings.puja")} value={pujaId} onChange={setPujaId} options={[{ value: "", label: tp("bookings.any") }, ...pujaItems.map((p) => ({ value: p.id, label: pickName(p.name, p.nameHi, locale) }))]} />
      <Field label={tp("bookings.search")} value={qDraft} onChangeText={setQDraft} placeholder={tp("bookings.searchHint")} maxLength={80} />
      <BigButton variant="secondary" label={tp("bookings.searchButton")} onPress={() => setQ(qDraft.trim())} />
      <LoadBoundary state={list.loading ? { status: "loading" } : list.error ? { status: "error", error: list.error } : { status: "ready", data: list.items }} onRetry={list.reload}>
        {(items) => (items.length === 0 ? <EmptyState>{tp("bookings.empty")}</EmptyState> : <View>{items.map((row) => <BookingCard key={row.id} row={row} />)}</View>)}
      </LoadBoundary>
      <LoadMore hasMore={list.hasMore} busy={list.moreBusy} error={list.moreError} onPress={() => void list.loadMore()} />
    </PortalScreen>
  );
}
