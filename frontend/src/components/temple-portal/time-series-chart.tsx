"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId, useState, type KeyboardEvent, type PointerEvent } from "react";
import { formatMoney } from "@/lib/bookings/money";
import { formatDateKey } from "@/lib/bookings/time";
import {
  areaPath,
  compactNumber,
  labelIndexes,
  linePath,
  nearestIndex,
  niceScale,
  scaleX,
  scaleY,
} from "@/lib/temple-portal/chart";
import type { Bucket, TimeseriesPoint } from "@/lib/temple-portal/types";
import { useContainerWidth } from "./use-container-width";

const HEIGHT = 240;
const MARGIN = { top: 14, right: 14, bottom: 30, left: 52 };

/** "12 Nov" for a day, "Week of 10 Nov", "Nov 2026" for a month. */
export function bucketLabel(
  bucket: Bucket,
  key: string,
  locale: string,
  weekOf: (date: string) => string,
): string {
  if (bucket === "month")
    return formatDateKey(key, locale, { month: "short", year: "numeric" });
  const day = formatDateKey(key, locale, { day: "numeric", month: "short" });
  return bucket === "week" ? weekOf(day) : day;
}

/**
 * One series over time: a 2px line with a 10% area wash, hairline gridlines, labelled axes,
 * one end-dot, and a hover/keyboard readout (arrow keys move the crosshair). Color is the
 * brand indigo (a single series needs no legend; the card title names it). The numbers are also in
 * the table view of the surrounding ChartFrame.
 */
export function TimeSeriesChart({
  points,
  bucket,
  money,
  seriesLabel,
}: {
  points: TimeseriesPoint[];
  bucket: Bucket;
  money: boolean;
  /** Names the series for assistive technology (e.g. "Offering amount"). */
  seriesLabel: string;
}) {
  const t = useTranslations("templePortal.chart");
  const locale = useLocale();
  const { ref, width } = useContainerWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const id = useId();

  const w = Math.max(240, width);
  const plotW = w - MARGIN.left - MARGIN.right;
  const plotH = HEIGHT - MARGIN.top - MARGIN.bottom;
  const max = Math.max(0, ...points.map((p) => p.value));
  const scale = niceScale(money ? max / 100 : max); // axis in rupees for money
  const axisMax = money ? scale.max * 100 : scale.max;

  const coords = points.map((p, i) => ({
    x: scaleX(i, points.length, plotW),
    y: scaleY(p.value, axisMax, plotH),
  }));
  const fmt = (v: number) => (money ? formatMoney(v) : String(v));
  const axisFmt = (tick: number) => compactNumber(tick); // rupees for money (tick is already rupees), counts otherwise
  const labels = labelIndexes(points.length, Math.max(2, Math.floor(plotW / 80)));
  const label = (p: TimeseriesPoint) =>
    bucketLabel(bucket, p.bucket, locale, (date) => t("weekOf", { date }));
  const last = coords.length - 1;
  const shown = active === null ? null : points[active];

  function onPointer(e: PointerEvent<SVGRectElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    setActive(nearestIndex(e.clientX - rect.left, points.length, plotW));
  }

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (points.length === 0) return;
    if (e.key === "ArrowRight") {
      e.preventDefault();
      setActive((a) => Math.min(points.length - 1, (a ?? -1) + 1));
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      setActive((a) => Math.max(0, (a ?? points.length) - 1));
    } else if (e.key === "Home") {
      e.preventDefault();
      setActive(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActive(points.length - 1);
    } else if (e.key === "Escape") {
      setActive(null);
    }
  }

  return (
    <div
      ref={ref}
      className="relative"
      tabIndex={0}
      role="group"
      aria-label={t("seriesAria", { series: seriesLabel })}
      aria-describedby={`${id}-readout`}
      onKeyDown={onKey}
      onBlur={() => setActive(null)}
      data-testid="time-series"
    >
      <p id={`${id}-readout`} className="sr-only" aria-live="polite">
        {shown ? `${label(shown)}: ${fmt(shown.value)}` : t("keyboardHint")}
      </p>
      <svg
        width={w}
        height={HEIGHT}
        viewBox={`0 0 ${w} ${HEIGHT}`}
        aria-hidden="true"
        className="block max-w-full"
      >
        <g transform={`translate(${MARGIN.left} ${MARGIN.top})`}>
          {scale.ticks.map((tick) => {
            const y = scaleY(money ? tick * 100 : tick, axisMax, plotH);
            return (
              <g key={tick}>
                <line
                  x1={0}
                  x2={plotW}
                  y1={y}
                  y2={y}
                  stroke="var(--ctx-line)"
                  strokeWidth={1}
                />
                <text
                  x={-8}
                  y={y}
                  textAnchor="end"
                  dominantBaseline="middle"
                  fontSize={12}
                  fill="var(--ctx-muted)"
                >
                  {money ? `₹${axisFmt(tick)}` : axisFmt(tick)}
                </text>
              </g>
            );
          })}
          {labels.map((i) => (
            <text
              key={i}
              x={coords[i]!.x}
              y={plotH + 20}
              textAnchor={i === 0 ? "start" : i === last ? "end" : "middle"}
              fontSize={12}
              fill="var(--ctx-muted)"
            >
              {label(points[i]!)}
            </text>
          ))}
          {coords.length > 0 ? (
            <>
              <path
                d={areaPath(coords, plotH)}
                fill="var(--color-indigo)"
                fillOpacity={0.1}
              />
              <path
                d={linePath(coords)}
                fill="none"
                stroke="var(--color-indigo)"
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              <circle
                cx={coords[last]!.x}
                cy={coords[last]!.y}
                r={4}
                fill="var(--color-indigo)"
                stroke="var(--color-warm-white)"
                strokeWidth={2}
              />
            </>
          ) : null}
          {active !== null && coords[active] ? (
            <g pointerEvents="none">
              <line
                x1={coords[active].x}
                x2={coords[active].x}
                y1={0}
                y2={plotH}
                stroke="var(--ctx-muted)"
                strokeWidth={1}
              />
              <circle
                cx={coords[active].x}
                cy={coords[active].y}
                r={5}
                fill="var(--color-indigo)"
                stroke="var(--color-warm-white)"
                strokeWidth={2}
              />
            </g>
          ) : null}
          <rect
            x={0}
            y={0}
            width={plotW}
            height={plotH}
            fill="transparent"
            onPointerMove={onPointer}
            onPointerDown={onPointer}
            onPointerLeave={() => setActive(null)}
          />
        </g>
      </svg>
      {shown && coords[active!] ? (
        <div
          aria-hidden="true"
          data-testid="chart-tooltip"
          className="pointer-events-none absolute z-10 rounded-md border border-ctx-line bg-warm-white px-3 py-2 type-body-sm text-ink shadow-card"
          style={{
            top: MARGIN.top,
            left: Math.min(
              Math.max(coords[active!]!.x + MARGIN.left - 60, 0),
              Math.max(0, w - 140),
            ),
          }}
        >
          <p className="text-ink-muted">{label(shown)}</p>
          <p className="font-semibold tabular-nums">{fmt(shown.value)}</p>
        </div>
      ) : null}
    </div>
  );
}
