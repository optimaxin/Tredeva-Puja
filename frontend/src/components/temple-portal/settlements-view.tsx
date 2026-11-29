"use client";

import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import { exportFilename, exportPath } from "@/lib/temple-portal/csv";
import {
  DEFAULT_PRESET,
  MAX_SETTLEMENT_DAYS,
  RANGE_PRESETS,
  rangeForPreset,
  rangeProblem,
} from "@/lib/temple-portal/range";
import type { DateRange } from "@/lib/temple-portal/types";
import { formatMoney } from "@/lib/bookings/money";
import {
  DateTime,
  DownloadButton,
  EmptyState,
  LoadBoundary,
  Money,
  StatusBadge,
} from "./common";
import { DataTable } from "./data-table";
import { DateRangePicker } from "./date-range-picker";
import { useTemplePortal } from "./portal-context";
import { StatCard } from "./stat-card";
import { TempleShell } from "./temple-shell";
import { useLoad } from "./use-load";

const SETTLEMENT_PRESETS = RANGE_PRESETS.filter((p) => p !== "thisFy");

/** /temple-portal/settlements: what was paid, what Tredeva kept (puja commission), what reached the temple. */
export function SettlementsView() {
  const t = useTranslations("templePortal.settlements");
  const { api, me, caps } = useTemplePortal();
  const [range, setRange] = useState<DateRange>(() => rangeForPreset(DEFAULT_PRESET));
  const valid = rangeProblem(range, MAX_SETTLEMENT_DAYS) === null;
  const load = useCallback(
    () => (valid ? api.settlements.get(range) : Promise.reject(new Error("range"))),
    [api, range, valid],
  );
  const { state, reload } = useLoad(load);

  return (
    <TempleShell
      title={t("title")}
      lead={t("lead")}
      actions={
        caps.canExport && valid ? (
          <DownloadButton
            label={t("export")}
            filename={exportFilename(me.temple.slug, "settlements", range)}
            fetchBlob={() => api.exportCsv(exportPath("settlements", range))}
          />
        ) : null
      }
    >
      <div className="flex flex-col gap-6">
        <DateRangePicker
          value={range}
          onChange={setRange}
          maxDays={MAX_SETTLEMENT_DAYS}
          presets={SETTLEMENT_PRESETS}
        />
        <p className="type-body-sm text-ctx-muted">
          {t("commissionNote", { percent: me.temple.commissionBps / 100 })}
        </p>
        {valid ? (
          <LoadBoundary state={state} onRetry={reload} rows={3}>
            {({ totals, lines }) => (
              <div className="flex flex-col gap-6">
                <div className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-2 lg:grid-cols-3 [&>*]:min-w-0">
                  <StatCard
                    label={t("gross")}
                    value={<Money paise={totals.grossPaise} />}
                    current={totals.grossPaise}
                    upIsGood={null}
                  />
                  <StatCard
                    label={t("commission")}
                    value={<Money paise={totals.commissionPaise} />}
                    current={totals.commissionPaise}
                    upIsGood={null}
                    hint={t("commissionHint")}
                  />
                  <StatCard
                    label={t("net")}
                    value={<Money paise={totals.netPaise} />}
                    current={totals.netPaise}
                    upIsGood={null}
                  />
                  <StatCard
                    testId="stat-processed"
                    label={t("processed")}
                    value={<Money paise={totals.processedPaise} />}
                    current={totals.processedPaise}
                    upIsGood={null}
                    hint={t("processedHint")}
                  />
                  <StatCard
                    testId="stat-pending"
                    label={t("pending")}
                    value={<Money paise={totals.pendingPaise} />}
                    current={totals.pendingPaise}
                    upIsGood={null}
                    hint={t("pendingHint")}
                  />
                  <StatCard
                    testId="stat-failed"
                    label={t("failed")}
                    value={<Money paise={totals.failedPaise} />}
                    current={totals.failedPaise}
                    upIsGood={null}
                    hint={t("failedHint")}
                  />
                </div>
                {lines.length === 0 ? (
                  <EmptyState>{t("empty")}</EmptyState>
                ) : (
                  <DataTable
                    caption={t("tableCaption")}
                    rows={lines}
                    rowKey={(l) => `${l.kind}-${l.reference}`}
                    columns={[
                      { key: "ref", header: t("colReference"), cell: (l) => l.reference },
                      {
                        key: "kind",
                        header: t("colKind"),
                        cell: (l) => t(`kind.${l.kind}`),
                      },
                      {
                        key: "at",
                        header: t("colDate"),
                        cell: (l) => <DateTime iso={l.at} />,
                      },
                      {
                        key: "gross",
                        header: t("gross"),
                        numeric: true,
                        cell: (l) => formatMoney(l.grossPaise),
                      },
                      {
                        key: "commission",
                        header: t("commission"),
                        numeric: true,
                        cell: (l) => formatMoney(l.commissionPaise),
                      },
                      {
                        key: "net",
                        header: t("net"),
                        numeric: true,
                        cell: (l) => formatMoney(l.netPaise),
                      },
                      {
                        key: "status",
                        header: t("colTransfer"),
                        cell: (l) => (
                          <StatusBadge group="transferStatus" value={l.transferStatus} />
                        ),
                      },
                    ]}
                  />
                )}
              </div>
            )}
          </LoadBoundary>
        ) : null}
      </div>
    </TempleShell>
  );
}
