"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/field";
import { Link } from "@/i18n/navigation";
import { pickName } from "@/lib/temples/format";
import { exportFilename, exportPath } from "@/lib/temple-portal/csv";
import { DEFAULT_PRESET, rangeForPreset, rangeProblem } from "@/lib/temple-portal/range";
import type { DateRange, PortalChadawaRow } from "@/lib/temple-portal/types";
import type { ChadawaStatus, TransferStatus } from "@/lib/temples/types";
import {
  DateTime,
  DownloadButton,
  EmptyState,
  LoadBoundary,
  LoadMore,
  Money,
  StatusBadge,
} from "./common";
import { DateRangePicker } from "./date-range-picker";
import { useTemplePortal } from "./portal-context";
import { TempleShell } from "./temple-shell";
import { useLoad, usePaged } from "./use-load";

// The portal lists paid and refunded offerings only (failed and unpaid ones never reach the temple).
const STATUSES: ChadawaStatus[] = ["paid", "refunded"];
const TRANSFERS: TransferStatus[] = ["pending", "processed", "failed", "reversed"];

/** The receipt button: managers and owners, paid transactions only (the API refuses viewers). */
export function ReceiptButton({ row }: { row: PortalChadawaRow }) {
  const t = useTranslations("templePortal.chadawa");
  const { api, caps } = useTemplePortal();
  if (!caps.canExport || row.status === "created" || row.status === "failed") return null;
  if (!row.receiptNumber) return null;
  return (
    <DownloadButton
      label={t("receipt")}
      filename={`receipt-${row.receiptNumber}.pdf`}
      fetchBlob={() => api.chadawa.receipt(row.id)}
    />
  );
}

function Row({ row }: { row: PortalChadawaRow }) {
  const t = useTranslations("templePortal.chadawa");
  const locale = useLocale();
  return (
    <Card className="flex flex-col gap-3" data-testid={`chadawa-${row.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 className="type-h3 text-ctx-heading">
          <Link href={`/temple-portal/chadawa/${row.id}`}>{row.reference}</Link>
        </h2>
        <div className="flex flex-wrap gap-2">
          <StatusBadge group="chadawaStatus" value={row.status} />
          <StatusBadge group="transferStatus" value={row.transferStatus} />
        </div>
      </div>
      <p className="type-body [overflow-wrap:anywhere] text-ctx-heading">
        {pickName(row.offeringName, row.offeringNameHi, locale)} ·{" "}
        <Money paise={row.offeringPaise} />
      </p>
      <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
        <Info label={t("devotee")} value={row.devoteeName} />
        <Info label={t("sankalp")} value={row.sankalpNames} />
        <div>
          <dt className="type-body-sm text-ctx-muted">{t("when")}</dt>
          <dd className="type-body-sm text-ctx-body">
            <DateTime iso={row.paidAt ?? row.createdAt} />
          </dd>
        </div>
        {row.refundedPaise > 0 ? (
          <div>
            <dt className="type-body-sm text-ctx-muted">{t("refunded")}</dt>
            <dd className="type-body-sm text-ctx-body">
              <Money paise={row.refundedPaise} />
            </dd>
          </div>
        ) : null}
      </dl>
      <div>
        <ReceiptButton row={row} />
      </div>
    </Card>
  );
}

function Info({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null;
  return (
    <div className="min-w-0">
      <dt className="type-body-sm text-ctx-muted">{label}</dt>
      <dd className="type-body-sm [overflow-wrap:anywhere] text-ctx-body">{value}</dd>
    </div>
  );
}

/** /temple-portal/chadawa: offerings received, filterable, with CSV export for managers. */
export function ChadawaView() {
  const t = useTranslations("templePortal.chadawa");
  const { api, me, caps } = useTemplePortal();
  const [range, setRange] = useState<DateRange>(() => rangeForPreset(DEFAULT_PRESET));
  const [status, setStatus] = useState<ChadawaStatus | "">("");
  const [transferStatus, setTransferStatus] = useState<TransferStatus | "">("");
  const [offeringId, setOfferingId] = useState("");
  const [qDraft, setQDraft] = useState("");
  const [q, setQ] = useState("");
  const valid = rangeProblem(range) === null;

  const loadOfferings = useCallback(() => api.offerings.list(), [api]);
  const offerings = useLoad(loadOfferings);

  const fetchPage = useCallback(
    (cursor: string | null) =>
      valid
        ? api.chadawa.list({
            status,
            transferStatus,
            offeringId: offeringId || undefined,
            from: range.from,
            to: range.to,
            q,
            cursor,
          })
        : Promise.resolve({ items: [], nextCursor: null }),
    [api, status, transferStatus, offeringId, range, q, valid],
  );
  const list = usePaged(fetchPage);
  const locale = useLocale();

  function search(e: FormEvent) {
    e.preventDefault();
    setQ(qDraft.trim());
  }

  return (
    <TempleShell
      title={t("title")}
      lead={t("lead")}
      actions={
        caps.canExport && valid ? (
          <DownloadButton
            label={t("export")}
            filename={exportFilename(me.temple.slug, "chadawa", range)}
            fetchBlob={() => api.exportCsv(exportPath("chadawa", range))}
          />
        ) : null
      }
    >
      <div className="flex flex-col gap-6">
        <DateRangePicker value={range} onChange={setRange} />
        <form
          onSubmit={search}
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
          role="search"
          aria-label={t("filters")}
        >
          <Field label={t("status")}>
            {(p) => (
              <Select
                {...p}
                value={status}
                onChange={(e) => setStatus(e.target.value as ChadawaStatus | "")}
              >
                <option value="">{t("any")}</option>
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {t(`statusName.${s}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t("transfer")}>
            {(p) => (
              <Select
                {...p}
                value={transferStatus}
                onChange={(e) => setTransferStatus(e.target.value as TransferStatus | "")}
              >
                <option value="">{t("any")}</option>
                {TRANSFERS.map((s) => (
                  <option key={s} value={s}>
                    {t(`transferName.${s}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t("offering")}>
            {(p) => (
              <Select
                {...p}
                value={offeringId}
                onChange={(e) => setOfferingId(e.target.value)}
              >
                <option value="">{t("any")}</option>
                {offerings.state.status === "ready"
                  ? offerings.state.data.items.map((o) => (
                      <option key={o.id} value={o.id}>
                        {locale === "hi" && o.nameHi ? o.nameHi : o.name}
                      </option>
                    ))
                  : null}
              </Select>
            )}
          </Field>
          <div className="flex items-end gap-2">
            <Field label={t("search")} className="min-w-0 flex-1">
              {(p) => (
                <Input
                  {...p}
                  type="search"
                  placeholder={t("searchHint")}
                  value={qDraft}
                  onChange={(e) => setQDraft(e.target.value)}
                />
              )}
            </Field>
            <Button type="submit" variant="secondary-light" className="mb-0.5 h-14">
              {t("searchButton")}
            </Button>
          </div>
        </form>

        <LoadBoundary
          state={
            list.loading
              ? { status: "loading" }
              : list.error
                ? { status: "error", error: list.error }
                : { status: "ready", data: list.items }
          }
          onRetry={list.reload}
          rows={3}
        >
          {(items) =>
            items.length === 0 ? (
              <EmptyState>{t("empty")}</EmptyState>
            ) : (
              <ul className="grid gap-4 lg:grid-cols-2">
                {items.map((row) => (
                  <li key={row.id} className="min-w-0">
                    <Row row={row} />
                  </li>
                ))}
              </ul>
            )
          }
        </LoadBoundary>
        <LoadMore
          hasMore={list.hasMore}
          busy={list.moreBusy}
          error={list.moreError}
          onClick={() => void list.loadMore()}
        />
      </div>
    </TempleShell>
  );
}

/** /temple-portal/chadawa/<id>. */
export function ChadawaDetailView({ id }: { id: string }) {
  const t = useTranslations("templePortal.chadawa");
  const { api } = useTemplePortal();
  const load = useCallback(() => api.chadawa.get(id), [api, id]);
  const { state, reload } = useLoad(load);
  return (
    <TempleShell title={t("detailTitle")} wide={false}>
      <div className="flex flex-col gap-4">
        <Link
          href="/temple-portal/chadawa"
          className="inline-flex min-h-11 items-center type-body-sm text-ctx-muted hover:text-ctx-heading"
        >
          {t("back")}
        </Link>
        <LoadBoundary state={state} onRetry={reload}>
          {(row) => (
            <div className="flex flex-col gap-4">
              <Row row={row} />
              {row.receiptNumber ? (
                <p className="type-body-sm text-ctx-muted">
                  {t("receiptNumber", { number: row.receiptNumber })}
                </p>
              ) : null}
              <p className="type-body-sm text-ctx-muted">{t("privacy")}</p>
            </div>
          )}
        </LoadBoundary>
      </div>
    </TempleShell>
  );
}
