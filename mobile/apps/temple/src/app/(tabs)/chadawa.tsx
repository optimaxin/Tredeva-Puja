import { useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { ChadawaCard } from "../../components/rows";
import { DateRangePicker, EmptyState, ExportButton, LoadBoundary, LoadMore, PortalScreen } from "../../components/portal";
import { Body, BigButton, ChoiceField, Field, H1 } from "../../components/ui";
import { exportFilename, exportPath } from "../../lib/csv";
import { DEFAULT_PRESET, rangeForPreset, rangeProblem } from "../../lib/range";
import type { ChadawaStatus, DateRange, TransferStatus } from "../../lib/types";
import { usePortal } from "../../state/portal";
import { useLoad, usePaged } from "../../state/use-load";
import { pickName, useT } from "../../strings";

// The portal lists paid and refunded offerings only (failed and unpaid ones never reach the temple).
const STATUSES: ChadawaStatus[] = ["paid", "refunded"];
const TRANSFERS: TransferStatus[] = ["pending", "processed", "failed", "reversed"];

/** Offerings received, filterable, with CSV export for managers and owners. */
export default function ChadawaList() {
  const { tp, locale } = useT();
  const router = useRouter();
  const { api, me, caps } = usePortal();
  const [range, setRange] = useState<DateRange>(() => rangeForPreset(DEFAULT_PRESET));
  const [status, setStatus] = useState<ChadawaStatus | "">("");
  const [transferStatus, setTransferStatus] = useState<TransferStatus | "">("");
  const [offeringId, setOfferingId] = useState("");
  const [qDraft, setQDraft] = useState("");
  const [q, setQ] = useState("");
  const valid = rangeProblem(range) === null;
  const offerings = useLoad(useCallback(() => api.offerings.list(), [api]));
  const fetchPage = useCallback(
    (cursor: string | null) =>
      valid ? api.chadawa.list({ status, transferStatus, offeringId: offeringId || undefined, from: range.from, to: range.to, q, cursor }) : Promise.resolve({ items: [], nextCursor: null }),
    [api, status, transferStatus, offeringId, range, q, valid],
  );
  const list = usePaged(fetchPage);
  const offeringItems = offerings.state.status === "ready" ? offerings.state.data.items : [];
  return (
    <PortalScreen onRefresh={list.reload} refreshing={false}>
      <H1>{tp("chadawa.title")}</H1>
      <Body muted>{tp("chadawa.lead")}</Body>
      <View style={{ height: 12 }} />
      {caps.canExport && valid ? <ExportButton label={tp("chadawa.export")} filename={exportFilename(me.temple.slug, "chadawa", range)} fetchText={() => api.exportCsv(exportPath("chadawa", range))} /> : null}
      <DateRangePicker value={range} onChange={setRange} />
      <ChoiceField label={tp("chadawa.status")} value={status} onChange={setStatus} options={[{ value: "", label: tp("chadawa.any") }, ...STATUSES.map((s) => ({ value: s, label: tp(`chadawa.statusName.${s}`) }))]} />
      <ChoiceField label={tp("chadawa.transfer")} value={transferStatus} onChange={setTransferStatus} options={[{ value: "", label: tp("chadawa.any") }, ...TRANSFERS.map((s) => ({ value: s, label: tp(`chadawa.transferName.${s}`) }))]} />
      <ChoiceField label={tp("chadawa.offering")} value={offeringId} onChange={setOfferingId} options={[{ value: "", label: tp("chadawa.any") }, ...offeringItems.map((o) => ({ value: o.id, label: pickName(o.name, o.nameHi, locale) }))]} />
      <Field label={tp("chadawa.search")} value={qDraft} onChangeText={setQDraft} placeholder={tp("chadawa.searchHint")} autoCapitalize="none" maxLength={80} />
      <BigButton variant="secondary" label={tp("chadawa.searchButton")} onPress={() => setQ(qDraft.trim())} />
      <LoadBoundary state={list.loading ? { status: "loading" } : list.error ? { status: "error", error: list.error } : { status: "ready", data: list.items }} onRetry={list.reload}>
        {(items) =>
          items.length === 0 ? (
            <EmptyState>{tp("chadawa.empty")}</EmptyState>
          ) : (
            <View>
              {items.map((row) => (
                <ChadawaCard key={row.id} row={row} onPress={() => router.push(`/chadawa/${row.id}` as never)} />
              ))}
            </View>
          )
        }
      </LoadBoundary>
      <LoadMore hasMore={list.hasMore} busy={list.moreBusy} error={list.moreError} onPress={() => void list.loadMore()} />
    </PortalScreen>
  );
}
