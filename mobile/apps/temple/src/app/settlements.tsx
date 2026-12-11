import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { spacing } from "@tredeva/shared";
import { useTheme } from "@tredeva/app-kit";
import { DateRangePicker, DateTime, EmptyState, ExportButton, LoadBoundary, PortalScreen, StatCard, StatusBadge } from "../components/portal";
import { Body, Card, H1 } from "../components/ui";
import { exportFilename, exportPath } from "../lib/csv";
import { formatMoney } from "../lib/money";
import { DEFAULT_PRESET, MAX_SETTLEMENT_DAYS, RANGE_PRESETS, rangeForPreset, rangeProblem } from "../lib/range";
import type { DateRange } from "../lib/types";
import { usePortal } from "../state/portal";
import { useLoad } from "../state/use-load";
import { useT } from "../strings";

// The financial-year preset can exceed 92 days, so settlements leave it out.
const PRESETS = RANGE_PRESETS.filter((p) => p !== "thisFy");

/** What was paid, what Tredeva kept (puja commission) and what reached the temple, for up to 92 days. */
export default function Settlements() {
  const { tp } = useT();
  const theme = useTheme();
  const { api, me, caps } = usePortal();
  const [range, setRange] = useState<DateRange>(() => rangeForPreset(DEFAULT_PRESET));
  const valid = rangeProblem(range, MAX_SETTLEMENT_DAYS) === null;
  const load = useCallback(() => (valid ? api.settlements.get(range) : Promise.reject(new Error("range"))), [api, range, valid]);
  const { state, reload } = useLoad(load);
  return (
    <PortalScreen>
      <H1>{tp("settlements.title")}</H1>
      <Body muted>{tp("settlements.lead")}</Body>
      <View style={{ height: 12 }} />
      {caps.canExport && valid ? <ExportButton label={tp("settlements.export")} filename={exportFilename(me.temple.slug, "settlements", range)} fetchText={() => api.exportCsv(exportPath("settlements", range))} /> : null}
      <DateRangePicker value={range} onChange={setRange} maxDays={MAX_SETTLEMENT_DAYS} presets={PRESETS} />
      <Body muted>{tp("settlements.commissionNote", { percent: me.temple.commissionBps / 100 })}</Body>
      <View style={{ height: 8 }} />
      {valid ? (
        <LoadBoundary state={state} onRetry={reload}>
          {({ totals, lines }) => (
            <View>
              <View style={{ flexDirection: "row", flexWrap: "wrap", marginHorizontal: -4 }}>
                <StatCard label={tp("settlements.gross")} value={formatMoney(totals.grossPaise)} current={totals.grossPaise} upIsGood={null} />
                <StatCard label={tp("settlements.commission")} value={formatMoney(totals.commissionPaise)} current={totals.commissionPaise} upIsGood={null} hint={tp("settlements.commissionHint")} />
                <StatCard label={tp("settlements.net")} value={formatMoney(totals.netPaise)} current={totals.netPaise} upIsGood={null} />
                <StatCard label={tp("settlements.processed")} value={formatMoney(totals.processedPaise)} current={totals.processedPaise} upIsGood={null} hint={tp("settlements.processedHint")} />
                <StatCard label={tp("settlements.pending")} value={formatMoney(totals.pendingPaise)} current={totals.pendingPaise} upIsGood={null} hint={tp("settlements.pendingHint")} />
                <StatCard label={tp("settlements.failed")} value={formatMoney(totals.failedPaise)} current={totals.failedPaise} upIsGood={null} hint={tp("settlements.failedHint")} />
              </View>
              {lines.length === 0 ? (
                <EmptyState>{tp("settlements.empty")}</EmptyState>
              ) : (
                lines.map((l) => (
                  <Card key={`${l.kind}-${l.reference}`}>
                    <Text style={{ color: theme.text, fontSize: 16, fontWeight: "700" }}>{l.reference}</Text>
                    <Text style={{ color: theme.textMuted, fontSize: 13, marginBottom: spacing.xs }}>
                      {`${tp(`settlements.kind.${l.kind}`)} · `}
                      <DateTime iso={l.at} />
                    </Text>
                    <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
                      <StatusBadge group="transferStatus" value={l.transferStatus} />
                    </View>
                    <Body>{`${tp("settlements.gross")}: ${formatMoney(l.grossPaise)}`}</Body>
                    <Body>{`${tp("settlements.commission")}: ${formatMoney(l.commissionPaise)}`}</Body>
                    <Body>{`${tp("settlements.net")}: ${formatMoney(l.netPaise)}`}</Body>
                  </Card>
                ))
              )}
            </View>
          )}
        </LoadBoundary>
      ) : null}
    </PortalScreen>
  );
}
