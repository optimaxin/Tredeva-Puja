"use client";

import { DownloadIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/field";
import {
  adminTemplesApi as defaultApi,
  type AdminTemplesApi,
} from "@/lib/api/admin-temples";
import { saveBlob } from "@/lib/bookings/download";
import { formatMoney } from "@/lib/bookings/money";
import { formatDateTimeIst, istDateKey } from "@/lib/bookings/time";
import { MAX_SETTLEMENT_DAYS, settlementRangeProblem } from "@/lib/temples/admin-form";
import type { SettlementReport } from "@/lib/temples/types";

type Api = Pick<AdminTemplesApi, "lookup" | "settlements">;

const dayKey = (offset: number) => istDateKey(new Date(Date.now() + offset * 86_400_000));

/**
 * /admin/settlements: per-temple totals and lines for an IST date range (at most 92 days), a drift
 * list, and a CSV export (audited server-side). The numbers are the API's, from the transaction
 * tables; nothing is recomputed here (`temples.settlement`).
 */
export function SettlementsAdmin({ api = defaultApi }: { api?: Api }) {
  const t = useTranslations("adminTemples.settlements");
  const tt = useTranslations("adminTemples.chadawa.transfer");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const [temples, setTemples] = useState<
    | { status: "loading" }
    | { status: "ready"; items: { id: string; name: string }[] }
    | { status: "error"; error: unknown }
  >({ status: "loading" });
  const [temple, setTemple] = useState("");
  const [from, setFrom] = useState(dayKey(-29));
  const [to, setTo] = useState(dayKey(0));
  const [report, setReport] = useState<
    | { status: "idle" }
    | { status: "loading" }
    | { status: "ready"; data: SettlementReport }
    | { status: "error"; error: unknown }
  >({ status: "idle" });
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.lookup().then(
      (p) => !cancelled && setTemples({ status: "ready", items: p.items }),
      (error: unknown) => !cancelled && setTemples({ status: "error", error }),
    );
    return () => {
      cancelled = true;
    };
  }, [api]);

  const rangeProblem = settlementRangeProblem(from, to);
  const canRun = temple !== "" && rangeProblem === null;

  async function run(e: React.FormEvent) {
    e.preventDefault();
    if (!canRun) return;
    setReport({ status: "loading" });
    try {
      setReport({
        status: "ready",
        data: await api.settlements.report({ temple, from, to }),
      });
    } catch (error) {
      setReport({ status: "error", error });
    }
  }

  async function exportCsv() {
    if (!canRun) return;
    setExporting(true);
    setExportError(null);
    try {
      saveBlob(
        await api.settlements.exportCsv({ temple, from, to }),
        `settlement-${from}-to-${to}.csv`,
      );
    } catch (e) {
      setExportError(describe(e));
    } finally {
      setExporting(false);
    }
  }

  const totals = report.status === "ready" ? report.data.totals : null;
  const rows: [string, string][] = totals
    ? [
        [t("totals.chadawaCount"), String(totals.chadawaCount)],
        [t("totals.offeringsCaptured"), formatMoney(totals.offeringsCapturedPaise)],
        [t("totals.transferred"), formatMoney(totals.transferredPaise)],
        [t("totals.refunded"), formatMoney(totals.refundedPaise)],
        [t("totals.feesKept"), formatMoney(totals.feesKeptPaise)],
        [t("totals.feeGst"), formatMoney(totals.feeGstPaise ?? 0)],
        [t("totals.pujaGross"), formatMoney(totals.pujaGrossPaise)],
        [t("totals.commission"), formatMoney(totals.commissionPaise)],
        [t("totals.netTransferred"), formatMoney(totals.netTransferredPaise)],
      ]
    : [];

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="type-h1 text-ctx-heading">{t("title")}</h1>
        <p className="mt-3 max-w-2xl type-lead text-ctx-body">
          {t("lead", { days: MAX_SETTLEMENT_DAYS })}
        </p>
      </header>

      <form
        onSubmit={run}
        noValidate
        className="grid max-w-3xl gap-4 sm:grid-cols-3"
        aria-label={t("formLabel")}
      >
        {temples.status === "error" ? (
          // Without `temples.manage` the list is refused: fall back to typing the temple id.
          <Field
            label={t("templeId")}
            hint={t("templeIdHint")}
            className="sm:col-span-3"
            required
          >
            {(p) => (
              <Input
                {...p}
                value={temple}
                autoComplete="off"
                onChange={(e) => setTemple(e.target.value.trim())}
              />
            )}
          </Field>
        ) : (
          <Field label={t("temple")} className="sm:col-span-3" required>
            {(p) => (
              <Select {...p} value={temple} onChange={(e) => setTemple(e.target.value)}>
                <option value="">
                  {temples.status === "loading" ? t("loading") : t("chooseTemple")}
                </option>
                {temples.status === "ready"
                  ? temples.items.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))
                  : null}
              </Select>
            )}
          </Field>
        )}
        <Field label={t("from")} required>
          {(p) => (
            <Input
              {...p}
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          )}
        </Field>
        <Field
          label={t("to")}
          error={
            rangeProblem
              ? t(`problem.${rangeProblem}`, { days: MAX_SETTLEMENT_DAYS })
              : undefined
          }
          required
        >
          {(p) => (
            <Input
              {...p}
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          )}
        </Field>
        <div className="flex flex-col justify-end gap-3 sm:flex-row sm:items-end">
          <Button
            type="submit"
            variant="primary-light"
            disabled={!canRun}
            loading={report.status === "loading"}
            loadingLabel={t("loading")}
          >
            {t("run")}
          </Button>
        </div>
      </form>

      {report.status === "loading" ? (
        <ListSkeleton rows={2} label={t("loading")} />
      ) : null}
      {report.status === "error" ? (
        <ErrorNotice>
          {t("loadError")} {describe(report.error)}
        </ErrorNotice>
      ) : null}

      {report.status === "ready" ? (
        <div className="flex flex-col gap-6" data-testid="settlement-report">
          <Card className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="type-h3 text-ctx-heading">
                {report.data.temple.name} · {report.data.from} → {report.data.to}
              </h2>
              <Button
                variant="secondary-light"
                size="sm"
                onClick={() => void exportCsv()}
                loading={exporting}
                loadingLabel={t("exporting")}
              >
                <DownloadIcon aria-hidden="true" className="size-4" />
                {t("export")}
              </Button>
            </div>
            {exportError ? <ErrorNotice>{exportError}</ErrorNotice> : null}
            <dl className="grid gap-2 sm:grid-cols-2">
              {rows.map(([label, value]) => (
                <div
                  key={label}
                  className="flex items-baseline justify-between gap-4 type-body text-ctx-body"
                >
                  <dt>{label}</dt>
                  <dd className="font-ui text-ctx-heading tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
            <p className="type-body-sm text-ctx-muted" data-testid="gst-note">
              {t("totals.feeGstNote")}
            </p>
          </Card>

          {report.data.drift.length > 0 ? (
            <Card variant="cream" className="flex flex-col gap-3" data-testid="drift">
              <h3 className="type-h3 text-ctx-heading">{t("driftTitle")}</h3>
              <p className="type-body-sm text-ctx-muted">{t("driftLead")}</p>
              <ul className="flex flex-col gap-1 type-body-sm text-ctx-body">
                {report.data.drift.map((d) => (
                  <li key={d.reference}>
                    {d.reference} · {t(`kind.${d.kind}`)} · {tt(d.transferStatus)} ·{" "}
                    {formatDateTimeIst(d.capturedAt, locale)}
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          <section aria-labelledby="lines-heading" className="flex flex-col gap-3">
            <h3 id="lines-heading" className="type-h3 text-ctx-heading">
              {t("linesTitle")}
            </h3>
            {report.data.lines.length === 0 ? (
              <p className="type-body text-ctx-body" data-testid="no-lines">
                {t("noLines")}
              </p>
            ) : (
              <ul className="flex flex-col gap-3">
                {report.data.lines.map((l) => (
                  <li key={`${l.kind}-${l.reference}`}>
                    <Card className="flex flex-col gap-2">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="type-label text-ctx-heading">{l.reference}</span>
                        <Badge variant="neutral">{t(`kind.${l.kind}`)}</Badge>
                      </div>
                      <p className="type-body-sm text-ctx-muted">
                        {formatDateTimeIst(l.at, locale)} · {tt(l.transferStatus)}
                      </p>
                      <dl className="grid gap-1 type-body-sm text-ctx-body sm:grid-cols-2">
                        <div className="flex justify-between gap-4">
                          <dt>{t("line.gross")}</dt>
                          <dd className="font-ui tabular-nums">
                            {formatMoney(l.grossPaise)}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-4">
                          <dt>
                            {t(l.kind === "chadawa" ? "line.fee" : "line.commission")}
                          </dt>
                          <dd className="font-ui tabular-nums">
                            {formatMoney(l.retainedPaise)}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-4">
                          <dt>{t("line.transferred")}</dt>
                          <dd className="font-ui tabular-nums">
                            {formatMoney(l.transferredPaise)}
                          </dd>
                        </div>
                        {l.feeGstPaise !== undefined ? (
                          <div
                            className="flex justify-between gap-4"
                            data-testid="line-fee-gst"
                          >
                            <dt>{t("line.feeGst")}</dt>
                            <dd className="font-ui tabular-nums">
                              {formatMoney(l.feeGstPaise)}
                            </dd>
                          </div>
                        ) : null}
                        <div className="flex justify-between gap-4">
                          <dt>{t("line.refunded")}</dt>
                          <dd className="font-ui tabular-nums">
                            {formatMoney(l.refundedPaise)}
                          </dd>
                        </div>
                      </dl>
                    </Card>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      ) : null}
    </div>
  );
}
