import { useCallback, useMemo, useState } from "react";
import { View } from "react-native";
import { LoadBoundary, DateRangePicker, EmptyState, BarList, PortalScreen, StatCard } from "../../components/portal";
import { Series } from "../../components/series";
import { Body, CheckRow, H1, H2 } from "../../components/ui";
import { formatBps, formatCount, formatMoney } from "../../lib/money";
import { DEFAULT_PRESET, rangeForPreset, rangeProblem } from "../../lib/range";
import type { DateRange, OfferingStat, PujaStat } from "../../lib/types";
import { usePortal } from "../../state/portal";
import { useLoad } from "../../state/use-load";
import { pickName, useT } from "../../strings";

/** The web dashboard: stat cards with period comparison, a time series, and per-offering and per-puja breakdowns. */
export default function Dashboard() {
  const { tp } = useT();
  const { caps } = usePortal();
  const [range, setRange] = useState<DateRange>(() => rangeForPreset(DEFAULT_PRESET));
  const [compare, setCompare] = useState(true);
  const valid = rangeProblem(range) === null;
  return (
    <PortalScreen>
      <H1>{tp("dashboard.title")}</H1>
      <Body muted>{tp("dashboard.lead")}</Body>
      <View style={{ height: 12 }} />
      <DateRangePicker value={range} onChange={setRange} />
      <CheckRow label={tp("dashboard.compare")} checked={compare} onChange={setCompare} />
      {valid ? (
        <>
          <Overview range={range} compare={compare} />
          <Series range={range} />
          <OfferingBreakdown range={range} />
          <PujaBreakdown range={range} />
          {!caps.canExport ? <Body muted>{tp("dashboard.viewerNoExport")}</Body> : null}
        </>
      ) : null}
    </PortalScreen>
  );
}

function Overview({ range, compare }: { range: DateRange; compare: boolean }) {
  const { tp } = useT();
  const { api } = usePortal();
  const load = useCallback(() => api.stats.overview(range, compare), [api, range, compare]);
  const { state, reload } = useLoad(load);
  return (
    <LoadBoundary state={state} onRetry={reload}>
      {(o) => {
        const p = compare ? o.previous : undefined;
        const grid = { flexDirection: "row", flexWrap: "wrap", marginHorizontal: -4 } as const;
        return (
          <View>
            <H2>{tp("dashboard.chadawaTitle")}</H2>
            <Body muted>{tp("dashboard.chadawaNote")}</Body>
            <View style={[grid, { marginTop: 8 }]}>
              <StatCard label={tp("dashboard.chadawa.receivedCount")} value={formatCount(o.chadawa.receivedCount)} current={o.chadawa.receivedCount} previous={p?.chadawa.receivedCount} upIsGood />
              <StatCard label={tp("dashboard.chadawa.offeringPaise")} value={formatMoney(o.chadawa.offeringPaise)} current={o.chadawa.offeringPaise} previous={p?.chadawa.offeringPaise} upIsGood />
              <StatCard label={tp("dashboard.chadawa.transferredPaise")} value={formatMoney(o.chadawa.transferredPaise)} current={o.chadawa.transferredPaise} previous={p?.chadawa.transferredPaise} upIsGood />
              <StatCard label={tp("dashboard.chadawa.pendingTransferPaise")} value={formatMoney(o.chadawa.pendingTransferPaise)} current={o.chadawa.pendingTransferPaise} previous={p?.chadawa.pendingTransferPaise} upIsGood={null} hint={tp("dashboard.chadawa.pendingHint")} />
              <StatCard label={tp("dashboard.chadawa.refundedPaise")} value={formatMoney(o.chadawa.refundedPaise)} current={o.chadawa.refundedPaise} previous={p?.chadawa.refundedPaise} upIsGood={false} hint={tp("dashboard.chadawa.refundedCount", { count: o.chadawa.refundedCount })} />
              <StatCard label={tp("dashboard.chadawa.avgOfferingPaise")} value={formatMoney(o.chadawa.avgOfferingPaise)} current={o.chadawa.avgOfferingPaise} previous={p?.chadawa.avgOfferingPaise} upIsGood={null} />
              <StatCard label={tp("dashboard.chadawa.uniqueDevotees")} value={formatCount(o.chadawa.uniqueDevotees)} current={o.chadawa.uniqueDevotees} previous={p?.chadawa.uniqueDevotees} upIsGood />
              <StatCard label={tp("dashboard.chadawa.failedTransferCount")} value={formatCount(o.chadawa.failedTransferCount)} current={o.chadawa.failedTransferCount} previous={p?.chadawa.failedTransferCount} upIsGood={false} hint={tp("dashboard.chadawa.reversedHint", { amount: formatMoney(o.chadawa.reversedPaise) })} />
            </View>
            <H2>{tp("dashboard.pujasTitle")}</H2>
            <View style={grid}>
              <StatCard label={tp("dashboard.pujas.bookingsConfirmed")} value={formatCount(o.pujas.bookingsConfirmed)} current={o.pujas.bookingsConfirmed} previous={p?.pujas.bookingsConfirmed} upIsGood />
              <StatCard label={tp("dashboard.pujas.grossPaise")} value={formatMoney(o.pujas.grossPaise)} current={o.pujas.grossPaise} previous={p?.pujas.grossPaise} upIsGood />
              <StatCard label={tp("dashboard.pujas.commissionPaise")} value={formatMoney(o.pujas.commissionPaise)} current={o.pujas.commissionPaise} previous={p?.pujas.commissionPaise} upIsGood={null} hint={tp("dashboard.pujas.commissionHint")} />
              <StatCard label={tp("dashboard.pujas.netPaise")} value={formatMoney(o.pujas.netPaise)} current={o.pujas.netPaise} previous={p?.pujas.netPaise} upIsGood />
              <StatCard label={tp("dashboard.pujas.seatsSold")} value={formatCount(o.pujas.seatsSold)} current={o.pujas.seatsSold} previous={p?.pujas.seatsSold} upIsGood hint={tp("dashboard.pujas.seatsOffered", { count: o.pujas.seatsOffered })} />
              <StatCard label={tp("dashboard.pujas.fillRate")} value={formatBps(o.pujas.fillRateBps)} current={o.pujas.fillRateBps} previous={p?.pujas.fillRateBps} upIsGood />
              <StatCard label={tp("dashboard.pujas.cancelledCount")} value={formatCount(o.pujas.cancelledCount)} current={o.pujas.cancelledCount} previous={p?.pujas.cancelledCount} upIsGood={false} />
              <StatCard label={tp("dashboard.pujas.refundedPaise")} value={formatMoney(o.pujas.refundedPaise)} current={o.pujas.refundedPaise} previous={p?.pujas.refundedPaise} upIsGood={false} />
            </View>
            <Body muted>{tp("dashboard.upcoming", { slots: o.upcoming.slots, seats: o.upcoming.seatsBooked })}</Body>
          </View>
        );
      }}
    </LoadBoundary>
  );
}

function OfferingBreakdown({ range }: { range: DateRange }) {
  const { tp, locale } = useT();
  const { api } = usePortal();
  const load = useCallback(() => api.stats.offerings(range), [api, range]);
  const { state, reload } = useLoad(load);
  return (
    <View>
      <H2>{tp("dashboard.offerings.title")}</H2>
      <LoadBoundary state={state} onRetry={reload}>
        {({ items }) => <OfferingChart items={items} locale={locale} />}
      </LoadBoundary>
    </View>
  );
}

function OfferingChart({ items, locale }: { items: OfferingStat[]; locale: string }) {
  const { tp } = useT();
  const sorted = useMemo(() => [...items].sort((a, b) => b.offeringPaise - a.offeringPaise), [items]);
  if (sorted.length === 0 || sorted.every((o) => o.count === 0)) return <EmptyState>{tp("dashboard.offerings.empty")}</EmptyState>;
  return (
    <View>
      <Body muted>{tp("dashboard.offerings.summary")}</Body>
      <View style={{ height: 8 }} />
      <BarList
        items={sorted.map((o) => ({
          id: o.offeringId,
          label: `${pickName(o.name, o.nameHi, locale)}${o.isActive ? "" : ` (${tp("dashboard.offerings.paused")})`}`,
          value: o.offeringPaise,
          valueText: formatMoney(o.offeringPaise),
          muted: !o.isActive,
          detail: <Body muted>{`${tp("dashboard.offerings.detailCount", { count: o.count })} · ${tp("dashboard.offerings.detailShare", { share: formatBps(o.shareBps) })} · ${tp("dashboard.offerings.detailAvg", { amount: formatMoney(o.avgPaise) })}`}</Body>,
        }))}
      />
    </View>
  );
}

function PujaBreakdown({ range }: { range: DateRange }) {
  const { tp, locale } = useT();
  const { api } = usePortal();
  const load = useCallback(() => api.stats.pujas(range), [api, range]);
  const { state, reload } = useLoad(load);
  return (
    <View>
      <H2>{tp("dashboard.pujaStats.title")}</H2>
      <LoadBoundary state={state} onRetry={reload}>
        {({ items }) => <PujaChart items={items} locale={locale} />}
      </LoadBoundary>
    </View>
  );
}

function PujaChart({ items, locale }: { items: PujaStat[]; locale: string }) {
  const { tp } = useT();
  const sorted = useMemo(() => [...items].sort((a, b) => b.grossPaise - a.grossPaise), [items]);
  if (sorted.length === 0 || sorted.every((p) => p.bookings === 0)) return <EmptyState>{tp("dashboard.pujaStats.empty")}</EmptyState>;
  return (
    <View>
      <Body muted>{tp("dashboard.pujaStats.summary")}</Body>
      <View style={{ height: 8 }} />
      <BarList
        items={sorted.map((p) => ({
          id: p.templePujaId,
          label: `${pickName(p.name, p.nameHi, locale)}${p.isActive ? "" : ` (${tp("dashboard.pujaStats.paused")})`}`,
          value: p.grossPaise,
          valueText: formatMoney(p.grossPaise),
          muted: !p.isActive,
          detail: <Body muted>{`${tp("dashboard.pujaStats.detailBookings", { count: p.bookings })} · ${tp("dashboard.pujaStats.detailSeats", { sold: p.seatsSold, offered: p.seatsOffered })} · ${tp("dashboard.pujaStats.detailFill", { fill: formatBps(p.fillRateBps) })}`}</Body>,
        }))}
      />
    </View>
  );
}
