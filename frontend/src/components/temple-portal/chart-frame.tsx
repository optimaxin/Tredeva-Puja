"use client";

import { useTranslations } from "next-intl";
import { useId, useState, type ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/**
 * Chart card: a title, a one-line takeaway, the chart, and a Chart/Table switch. The table is
 * the accessible equivalent of the chart (same numbers, nothing hidden behind a hover).
 */
export function ChartFrame({
  title,
  summary,
  controls,
  chart,
  table,
}: {
  title: string;
  /** What the chart says in a sentence (also its accessible description). */
  summary?: string;
  controls?: ReactNode;
  chart: ReactNode;
  table: ReactNode;
}) {
  const t = useTranslations("templePortal.chart");
  const [view, setView] = useState<"chart" | "table">("chart");
  const id = useId();
  return (
    <Card className="flex flex-col gap-4" data-testid="chart-frame">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={`${id}-title`} className="type-h3 text-ctx-heading">
            {title}
          </h2>
          {summary ? (
            <p id={`${id}-summary`} className="mt-1 type-body-sm text-ctx-muted">
              {summary}
            </p>
          ) : null}
        </div>
        <div
          role="group"
          aria-label={t("viewSwitch")}
          className="flex rounded-pill border border-ctx-line p-0.5"
        >
          {(["chart", "table"] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => setView(v)}
              className={cn(
                "min-h-11 cursor-pointer rounded-pill px-4 type-label transition-colors",
                view === v
                  ? "bg-ctx-solid text-ctx-solid-fg"
                  : "text-ctx-heading hover:bg-ctx-line",
              )}
            >
              {t(v)}
            </button>
          ))}
        </div>
      </div>
      {controls ? <div className="flex flex-wrap gap-3">{controls}</div> : null}
      <div
        role="group"
        aria-labelledby={`${id}-title`}
        aria-describedby={summary ? `${id}-summary` : undefined}
      >
        {view === "chart" ? chart : table}
      </div>
    </Card>
  );
}
