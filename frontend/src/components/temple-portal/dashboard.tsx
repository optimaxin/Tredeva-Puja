"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useMemo, useState } from "react";
import { Field, Select } from "@/components/ui/field";
import { formatBps, formatMoney } from "@/lib/bookings/money";
import { isMoneyMetric, summarise } from "@/lib/temple-portal/chart";
import {
  DEFAULT_PRESET,
  defaultBucket,
  rangeForPreset,
  rangeProblem,
} from "@/lib/temple-portal/range";
import {
  BUCKETS,
  TIMESERIES_METRICS,
  type Bucket,
  type DateRange,
  type OfferingStat,
  type PujaStat,
  type TimeseriesMetric,
} from "@/lib/temple-portal/types";
import { pickName } from "@/lib/temples/format";
import { BarList } from "./bar-list";
import { ChartFrame } from "./chart-frame";
import { LoadBoundary, Money } from "./common";
import { DataTable } from "./data-table";
import { DateRangePicker } from "./date-range-picker";
import { useTemplePortal } from "./portal-context";
import { StatCard } from "./stat-card";
import { TempleShell } from "./temple-shell";
import { bucketLabel, TimeSeriesChart } from "./time-series-chart";
import { useLoad } from "./use-load";

const num = (n: number) => new Intl.NumberFormat("en-IN").format(n);

/** /temple-portal: stat cards with period comparison, a time series, and per-offering and per-puja breakdowns. */
export function TempleDashboard() {
  const t = useTranslations("templePortal.dashboard");
  const { caps } = useTemplePortal();
  const [range, setRange] = useState<DateRange>(() => rangeForPreset(DEFAULT_PRESET));
  const [compare, setCompare] = useState(true);
  const valid = rangeProblem(range) === null;

  return (
    <TempleShell title={t("title")} lead={t("lead")}>
      <div className="flex flex-col gap-8">
        <div className="flex flex-col gap-4">
          <DateRangePicker value={range} onChange={setRange} />
          <label className="flex min-h-11 items-center gap-3">
            <input
              type="checkbox"
              className="size-5 shrink-0 accent-[var(--gold,#c9a227)]"
              checked={compare}
              onChange={(e) => setCompare(e.target.checked)}
            />
            <span className="type-body-sm text-ctx-body">{t("compare")}</span>
          </label>
        </div>
        {valid ? (
          <>
            <Overview range={range} compare={compare} />
            <Series range={range} />
            <OfferingBreakdown range={range} />
            <PujaBreakdown range={range} />
            {!caps.canExport ? (
              <p className="type-body-sm text-ctx-muted">{t("viewerNoExport")}</p>
            ) : null}
          </>
        ) : null}
      </div>
    </TempleShell>
  );
}

function Overview({ range, compare }: { range: DateRange; compare: boolean }) {
  const t = useTranslations("templePortal.dashboard");
  const { api } = useTemplePortal();
  const load = useCallback(
    () => api.stats.overview(range, compare),
    [api, range, compare],
  );
  const { state, reload } = useLoad(load);
  return (
    <LoadBoundary state={state} onRetry={reload} rows={3}>
      {(o) => {
        const p = compare ? o.previous : undefined;
        return (
          <div className="flex flex-col gap-8">
            <section aria-labelledby="dash-chadawa" className="flex flex-col gap-4">
              <h2 id="dash-chadawa" className="type-h2 text-ctx-heading">
                {t("chadawaTitle")}
              </h2>
              <p className="type-body-sm text-ctx-muted">{t("chadawaNote")}</p>
              <div className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-2 lg:grid-cols-4 [&>*]:min-w-0">
                <StatCard
                  testId="stat-received"
                  label={t("chadawa.receivedCount")}
                  value={num(o.chadawa.receivedCount)}
                  current={o.chadawa.receivedCount}
                  previous={p?.chadawa.receivedCount}
                  upIsGood
                />
                <StatCard
                  testId="stat-offering"
                  label={t("chadawa.offeringPaise")}
                  value={<Money paise={o.chadawa.offeringPaise} />}
                  current={o.chadawa.offeringPaise}
                  previous={p?.chadawa.offeringPaise}
                  upIsGood
                />
                <StatCard
                  label={t("chadawa.transferredPaise")}
                  value={<Money paise={o.chadawa.transferredPaise} />}
                  current={o.chadawa.transferredPaise}
                  previous={p?.chadawa.transferredPaise}
                  upIsGood
                />
                <StatCard
                  label={t("chadawa.pendingTransferPaise")}
                  value={<Money paise={o.chadawa.pendingTransferPaise} />}
                  current={o.chadawa.pendingTransferPaise}
                  previous={p?.chadawa.pendingTransferPaise}
                  upIsGood={null}
                  hint={t("chadawa.pendingHint")}
                />
                <StatCard
                  testId="stat-refunded"
                  label={t("chadawa.refundedPaise")}
                  value={<Money paise={o.chadawa.refundedPaise} />}
                  current={o.chadawa.refundedPaise}
                  previous={p?.chadawa.refundedPaise}
                  upIsGood={false}
                  hint={t("chadawa.refundedCount", { count: o.chadawa.refundedCount })}
                />
                <StatCard
                  label={t("chadawa.avgOfferingPaise")}
                  value={<Money paise={o.chadawa.avgOfferingPaise} />}
                  current={o.chadawa.avgOfferingPaise}
                  previous={p?.chadawa.avgOfferingPaise}
                  upIsGood={null}
                />
                <StatCard
                  label={t("chadawa.uniqueDevotees")}
                  value={num(o.chadawa.uniqueDevotees)}
                  current={o.chadawa.uniqueDevotees}
                  previous={p?.chadawa.uniqueDevotees}
                  upIsGood
                />
                <StatCard
                  testId="stat-failed"
                  label={t("chadawa.failedTransferCount")}
                  value={num(o.chadawa.failedTransferCount)}
                  current={o.chadawa.failedTransferCount}
                  previous={p?.chadawa.failedTransferCount}
                  upIsGood={false}
                  hint={t("chadawa.reversedHint", {
                    amount: formatMoney(o.chadawa.reversedPaise),
                  })}
                />
              </div>
            </section>

            <section aria-labelledby="dash-pujas" className="flex flex-col gap-4">
              <h2 id="dash-pujas" className="type-h2 text-ctx-heading">
                {t("pujasTitle")}
              </h2>
              <div className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-2 lg:grid-cols-4 [&>*]:min-w-0">
                <StatCard
                  testId="stat-bookings"
                  label={t("pujas.bookingsConfirmed")}
                  value={num(o.pujas.bookingsConfirmed)}
                  current={o.pujas.bookingsConfirmed}
                  previous={p?.pujas.bookingsConfirmed}
                  upIsGood
                />
                <StatCard
                  label={t("pujas.grossPaise")}
                  value={<Money paise={o.pujas.grossPaise} />}
                  current={o.pujas.grossPaise}
                  previous={p?.pujas.grossPaise}
                  upIsGood
                />
                <StatCard
                  label={t("pujas.commissionPaise")}
                  value={<Money paise={o.pujas.commissionPaise} />}
                  current={o.pujas.commissionPaise}
                  previous={p?.pujas.commissionPaise}
                  upIsGood={null}
                  hint={t("pujas.commissionHint")}
                />
                <StatCard
                  label={t("pujas.netPaise")}
                  value={<Money paise={o.pujas.netPaise} />}
                  current={o.pujas.netPaise}
                  previous={p?.pujas.netPaise}
                  upIsGood
                />
                <StatCard
                  label={t("pujas.seatsSold")}
                  value={num(o.pujas.seatsSold)}
                  current={o.pujas.seatsSold}
                  previous={p?.pujas.seatsSold}
                  upIsGood
                  hint={t("pujas.seatsOffered", { count: o.pujas.seatsOffered })}
                />
                <StatCard
                  testId="stat-fill"
                  label={t("pujas.fillRate")}
                  value={formatBps(o.pujas.fillRateBps)}
                  current={o.pujas.fillRateBps}
                  previous={p?.pujas.fillRateBps}
                  upIsGood
                />
                <StatCard
                  label={t("pujas.cancelledCount")}
                  value={num(o.pujas.cancelledCount)}
                  current={o.pujas.cancelledCount}
                  previous={p?.pujas.cancelledCount}
                  upIsGood={false}
                />
                <StatCard
                  label={t("pujas.refundedPaise")}
                  value={<Money paise={o.pujas.refundedPaise} />}
                  current={o.pujas.refundedPaise}
                  previous={p?.pujas.refundedPaise}
                  upIsGood={false}
                />
              </div>
              <p className="type-body-sm text-ctx-muted" data-testid="upcoming">
                {t("upcoming", {
                  slots: o.upcoming.slots,
                  seats: o.upcoming.seatsBooked,
                })}
              </p>
            </section>
          </div>
        );
      }}
    </LoadBoundary>
  );
}

function Series({ range }: { range: DateRange }) {
  const t = useTranslations("templePortal.dashboard");
  const locale = useLocale();
  const { api } = useTemplePortal();
  const [metric, setMetric] = useState<TimeseriesMetric>("chadawa_offering");
  const rangeKey = `${range.from}_${range.to}`;
  const [picked, setPicked] = useState<{ rangeKey: string; bucket: Bucket } | null>(null);
  const bucket =
    picked && picked.rangeKey === rangeKey ? picked.bucket : defaultBucket(range);
  const load = useCallback(
    () => api.stats.timeseries(range, metric, bucket),
    [api, range, metric, bucket],
  );
  const { state, reload } = useLoad(load);
  const money = isMoneyMetric(metric);

  const controls = (
    <div className="grid w-full gap-3 sm:max-w-xl sm:grid-cols-2">
      <Field label={t("series.metric")}>
        {(p) => (
          <Select
            {...p}
            value={metric}
            onChange={(e) => setMetric(e.target.value as TimeseriesMetric)}
          >
            {TIMESERIES_METRICS.map((m) => (
              <option key={m} value={m}>
                {t(`series.metrics.${m}`)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label={t("series.bucket")}>
        {(p) => (
          <Select
            {...p}
            value={bucket}
            onChange={(e) => setPicked({ rangeKey, bucket: e.target.value as Bucket })}
          >
            {BUCKETS.map((b) => (
              <option key={b} value={b}>
                {t(`series.buckets.${b}`)}
              </option>
            ))}
          </Select>
        )}
      </Field>
    </div>
  );

  return (
    <LoadBoundary state={state} onRetry={reload}>
      {({ points }) => {
        const s = summarise(points);
        const fmt = (v: number) => (money ? formatMoney(v) : num(v));
        const summary =
          s.peak === null
            ? t("series.empty")
            : t("series.summary", {
                total: fmt(s.total),
                peak: fmt(s.peak.value),
                when: bucketLabel(bucket, s.peak.bucket, locale, (date) =>
                  t("series.weekOf", { date }),
                ),
              });
        return (
          <ChartFrame
            title={t("series.title", { metric: t(`series.metrics.${metric}`) })}
            summary={summary}
            controls={controls}
            chart={
              <TimeSeriesChart
                points={points}
                bucket={bucket}
                money={money}
                seriesLabel={t(`series.metrics.${metric}`)}
              />
            }
            table={
              <DataTable
                caption={t("series.tableCaption", {
                  metric: t(`series.metrics.${metric}`),
                })}
                rows={points}
                rowKey={(p) => p.bucket}
                columns={[
                  {
                    key: "bucket",
                    header: t("series.colPeriod"),
                    cell: (p) =>
                      bucketLabel(bucket, p.bucket, locale, (date) =>
                        t("series.weekOf", { date }),
                      ),
                  },
                  {
                    key: "value",
                    header: t(`series.metrics.${metric}`),
                    numeric: true,
                    cell: (p) => fmt(p.value),
                  },
                ]}
              />
            }
          />
        );
      }}
    </LoadBoundary>
  );
}

function OfferingBreakdown({ range }: { range: DateRange }) {
  const { api } = useTemplePortal();
  const load = useCallback(() => api.stats.offerings(range), [api, range]);
  const { state, reload } = useLoad(load);
  return (
    <LoadBoundary state={state} onRetry={reload}>
      {({ items }) => <OfferingChart items={items} />}
    </LoadBoundary>
  );
}

function OfferingChart({ items }: { items: OfferingStat[] }) {
  const t = useTranslations("templePortal.dashboard.offerings");
  const locale = useLocale();
  const sorted = useMemo(
    () => [...items].sort((a, b) => b.offeringPaise - a.offeringPaise),
    [items],
  );
  const name = (o: OfferingStat) => pickName(o.name, o.nameHi, locale);
  const empty = sorted.length === 0 || sorted.every((o) => o.count === 0);
  return (
    <ChartFrame
      title={t("title")}
      summary={empty ? undefined : t("summary")}
      chart={
        empty ? (
          <p className="type-body text-ctx-muted">{t("empty")}</p>
        ) : (
          <BarList
            ariaLabel={t("title")}
            items={sorted.map((o) => ({
              id: o.offeringId,
              label: name(o),
              value: o.offeringPaise,
              valueText: formatMoney(o.offeringPaise),
              muted: !o.isActive,
              detail: (
                <>
                  <p>{t("detailCount", { count: o.count })}</p>
                  <p>{t("detailShare", { share: formatBps(o.shareBps) })}</p>
                  <p>{t("detailAvg", { amount: formatMoney(o.avgPaise) })}</p>
                </>
              ),
            }))}
          />
        )
      }
      table={
        <DataTable
          caption={t("tableCaption")}
          rows={sorted}
          rowKey={(o) => o.offeringId}
          columns={[
            { key: "name", header: t("colName"), cell: name },
            {
              key: "count",
              header: t("colCount"),
              numeric: true,
              cell: (o) => num(o.count),
            },
            {
              key: "amount",
              header: t("colAmount"),
              numeric: true,
              cell: (o) => <Money paise={o.offeringPaise} />,
            },
            {
              key: "share",
              header: t("colShare"),
              numeric: true,
              cell: (o) => formatBps(o.shareBps),
            },
            {
              key: "avg",
              header: t("colAvg"),
              numeric: true,
              cell: (o) => <Money paise={o.avgPaise} />,
            },
            {
              key: "state",
              header: t("colState"),
              cell: (o) => (o.isActive ? t("active") : t("paused")),
            },
          ]}
        />
      }
    />
  );
}

function PujaBreakdown({ range }: { range: DateRange }) {
  const { api } = useTemplePortal();
  const load = useCallback(() => api.stats.pujas(range), [api, range]);
  const { state, reload } = useLoad(load);
  return (
    <LoadBoundary state={state} onRetry={reload}>
      {({ items }) => <PujaChart items={items} />}
    </LoadBoundary>
  );
}

function PujaChart({ items }: { items: PujaStat[] }) {
  const t = useTranslations("templePortal.dashboard.pujaStats");
  const locale = useLocale();
  const sorted = useMemo(
    () => [...items].sort((a, b) => b.grossPaise - a.grossPaise),
    [items],
  );
  const name = (p: PujaStat) => pickName(p.name, p.nameHi, locale);
  const empty = sorted.length === 0 || sorted.every((p) => p.bookings === 0);
  return (
    <ChartFrame
      title={t("title")}
      summary={empty ? undefined : t("summary")}
      chart={
        empty ? (
          <p className="type-body text-ctx-muted">{t("empty")}</p>
        ) : (
          <BarList
            ariaLabel={t("title")}
            items={sorted.map((p) => ({
              id: p.templePujaId,
              label: name(p),
              value: p.grossPaise,
              valueText: formatMoney(p.grossPaise),
              muted: !p.isActive,
              detail: (
                <>
                  <p>{t("detailBookings", { count: p.bookings })}</p>
                  <p>
                    {t("detailSeats", { sold: p.seatsSold, offered: p.seatsOffered })}
                  </p>
                  <p>{t("detailFill", { fill: formatBps(p.fillRateBps) })}</p>
                </>
              ),
            }))}
          />
        )
      }
      table={
        <DataTable
          caption={t("tableCaption")}
          rows={sorted}
          rowKey={(p) => p.templePujaId}
          columns={[
            { key: "name", header: t("colName"), cell: name },
            {
              key: "bookings",
              header: t("colBookings"),
              numeric: true,
              cell: (p) => num(p.bookings),
            },
            {
              key: "gross",
              header: t("colGross"),
              numeric: true,
              cell: (p) => <Money paise={p.grossPaise} />,
            },
            {
              key: "seats",
              header: t("colSeats"),
              numeric: true,
              cell: (p) => `${num(p.seatsSold)} / ${num(p.seatsOffered)}`,
            },
            {
              key: "fill",
              header: t("colFill"),
              numeric: true,
              cell: (p) => formatBps(p.fillRateBps),
            },
            {
              key: "state",
              header: t("colState"),
              cell: (p) => (p.isActive ? t("active") : t("paused")),
            },
          ]}
        />
      }
    />
  );
}
