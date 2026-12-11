import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { spacing } from "@tredeva/shared";
import { useTheme } from "@tredeva/app-kit";
import { barFractions, bucketLabel, compactNumber, isMoneyMetric, labelIndexes, summarise } from "../lib/chart";
import { formatCount, formatMoney } from "../lib/money";
import { defaultBucket } from "../lib/range";
import { BUCKETS, TIMESERIES_METRICS, type Bucket, type DateRange, type TimeseriesMetric, type TimeseriesPoint } from "../lib/types";
import { usePortal } from "../state/portal";
import { useLoad } from "../state/use-load";
import { useT } from "../strings";
import { LoadBoundary } from "./portal";
import { Body, Card, ChoiceField, Chip, H2 } from "./ui";

const CHART_HEIGHT = 140;

/** Bars as plain Views (no SVG dependency): height = share of the tallest bar, with first/peak/last labels and a table view. */
function Bars({ points, bucket, money, label }: { points: TimeseriesPoint[]; bucket: Bucket; money: boolean; label: string }) {
  const theme = useTheme();
  const { tp, locale } = useT();
  const fractions = barFractions(points);
  const show = new Set(labelIndexes(points.length, 4));
  const fmt = (v: number) => (money ? formatMoney(v) : formatCount(v));
  const weekOf = (date: string) => tp("chart.weekOf", { date });
  const max = points.reduce((m, p) => Math.max(m, p.value), 0);
  return (
    <View accessible accessibilityLabel={`${label}. ${fmt(max)}`}>
      <Text style={{ color: theme.textMuted, fontSize: 12 }}>{money ? `₹${compactNumber(max / 100)}` : compactNumber(max)}</Text>
      <View style={{ height: CHART_HEIGHT, flexDirection: "row", alignItems: "flex-end", borderBottomWidth: 1, borderBottomColor: theme.border }}>
        {points.map((p, i) => (
          <View key={p.bucket} style={{ flex: 1, marginHorizontal: points.length > 45 ? 0 : 1, height: Math.max(p.value > 0 ? 3 : 1, Math.round((fractions[i] ?? 0) * CHART_HEIGHT)), backgroundColor: p.value > 0 ? theme.accent : theme.border }} />
        ))}
      </View>
      <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 4 }}>
        {points.map((p, i) => (show.has(i) ? <Text key={p.bucket} style={{ color: theme.textMuted, fontSize: 11 }}>{bucketLabel(bucket, p.bucket, locale, weekOf).replace(/ \d{4}$/, "")}</Text> : null))}
      </View>
    </View>
  );
}

/** Time series with metric + bucket pickers and a chart/table switch (the web Series section). */
export function Series({ range }: { range: DateRange }) {
  const { tp, locale } = useT();
  const { api } = usePortal();
  const [metric, setMetric] = useState<TimeseriesMetric>("chadawa_offering");
  const rangeKey = `${range.from}_${range.to}`;
  const [picked, setPicked] = useState<{ rangeKey: string; bucket: Bucket } | null>(null);
  const [view, setView] = useState<"chart" | "table">("chart");
  const bucket = picked && picked.rangeKey === rangeKey ? picked.bucket : defaultBucket(range);
  const load = useCallback(() => api.stats.timeseries(range, metric, bucket), [api, range, metric, bucket]);
  const { state, reload } = useLoad(load);
  const money = isMoneyMetric(metric);
  const metricLabel = tp(`dashboard.series.metrics.${metric}`);
  return (
    <View>
      <H2>{tp("dashboard.series.title", { metric: metricLabel })}</H2>
      <ChoiceField label={tp("dashboard.series.metric")} value={metric} onChange={setMetric} options={TIMESERIES_METRICS.map((m) => ({ value: m, label: tp(`dashboard.series.metrics.${m}`) }))} />
      <ChoiceField label={tp("dashboard.series.bucket")} value={bucket} onChange={(b) => setPicked({ rangeKey, bucket: b })} options={BUCKETS.map((b) => ({ value: b, label: tp(`dashboard.series.buckets.${b}`) }))} />
      <LoadBoundary state={state} onRetry={reload}>
        {({ points }) => {
          const s = summarise(points);
          const fmt = (v: number) => (money ? formatMoney(v) : formatCount(v));
          const weekOf = (date: string) => tp("dashboard.series.weekOf", { date });
          const summary = s.peak === null ? tp("dashboard.series.empty") : tp("dashboard.series.summary", { total: fmt(s.total), peak: fmt(s.peak.value), when: bucketLabel(bucket, s.peak.bucket, locale, weekOf) });
          return (
            <Card>
              <Body muted>{summary}</Body>
              <View style={{ flexDirection: "row", marginVertical: spacing.sm }}>
                <Chip label={tp("chart.chart")} selected={view === "chart"} onPress={() => setView("chart")} />
                <Chip label={tp("chart.table")} selected={view === "table"} onPress={() => setView("table")} />
              </View>
              {view === "chart" ? (
                points.length > 0 ? <Bars points={points} bucket={bucket} money={money} label={metricLabel} /> : null
              ) : (
                <View>
                  <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 4 }}>
                    <Body muted>{tp("dashboard.series.colPeriod")}</Body>
                    <Body muted>{metricLabel}</Body>
                  </View>
                  {points.map((p) => (
                    <View key={p.bucket} style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 4 }}>
                      <Body>{bucketLabel(bucket, p.bucket, locale, weekOf)}</Body>
                      <Body>{fmt(p.value)}</Body>
                    </View>
                  ))}
                </View>
              )}
            </Card>
          );
        }}
      </LoadBoundary>
    </View>
  );
}
