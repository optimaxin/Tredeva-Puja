"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/field";
import { exportFilename, exportPath } from "@/lib/temple-portal/csv";
import { pickName } from "@/lib/temples/format";
import { DEFAULT_PRESET, rangeForPreset, rangeProblem } from "@/lib/temple-portal/range";
import type { DateRange, PortalBookingRow } from "@/lib/temple-portal/types";
import type { TempleBookingStatus } from "@/lib/temples/types";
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

const STATUSES: TempleBookingStatus[] = [
  "confirmed",
  "held",
  "cancelled",
  "refunded",
  "expired",
];

function BookingRow({ row }: { row: PortalBookingRow }) {
  const t = useTranslations("templePortal.bookings");
  const locale = useLocale();
  return (
    <Card className="flex flex-col gap-3" data-testid={`booking-${row.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 className="type-h3 text-ctx-heading">{row.reference}</h2>
        <div className="flex flex-wrap gap-2">
          <StatusBadge group="bookingStatus" value={row.status} />
          <StatusBadge group="transferStatus" value={row.transferStatus} />
        </div>
      </div>
      <p className="type-body [overflow-wrap:anywhere] text-ctx-heading">
        {pickName(row.pujaName, row.pujaNameHi, locale)} · {t(`mode.${row.viewingMode}`)}
      </p>
      <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
        <div>
          <dt className="type-body-sm text-ctx-muted">{t("slot")}</dt>
          <dd className="type-body-sm text-ctx-body">
            <DateTime iso={row.slotStartsAt} />
          </dd>
        </div>
        {row.devoteeName ? (
          <div className="min-w-0">
            <dt className="type-body-sm text-ctx-muted">{t("devotee")}</dt>
            <dd className="type-body-sm [overflow-wrap:anywhere] text-ctx-body">
              {row.devoteeName}
            </dd>
          </div>
        ) : null}
        {row.sankalpNames ? (
          <div className="min-w-0 sm:col-span-2">
            <dt className="type-body-sm text-ctx-muted">{t("sankalp")}</dt>
            <dd className="type-body-sm [overflow-wrap:anywhere] text-ctx-body">
              {row.sankalpNames}
            </dd>
          </div>
        ) : null}
        <div>
          <dt className="type-body-sm text-ctx-muted">{t("price")}</dt>
          <dd className="type-body-sm text-ctx-body">
            <Money paise={row.pricePaise} />
          </dd>
        </div>
        <div>
          <dt className="type-body-sm text-ctx-muted">{t("commission")}</dt>
          <dd className="type-body-sm text-ctx-body">
            <Money paise={row.commissionPaise} />
          </dd>
        </div>
        <div>
          <dt className="type-body-sm text-ctx-muted">{t("net")}</dt>
          <dd className="type-body-sm font-semibold text-ctx-heading">
            <Money paise={row.netPaise} />
          </dd>
        </div>
      </dl>
    </Card>
  );
}

/** /temple-portal/bookings: temple puja bookings, filterable, with CSV export for managers. */
export function BookingsView() {
  const t = useTranslations("templePortal.bookings");
  const locale = useLocale();
  const { api, me, caps } = useTemplePortal();
  const [range, setRange] = useState<DateRange>(() => rangeForPreset(DEFAULT_PRESET));
  const [status, setStatus] = useState<TempleBookingStatus | "">("");
  const [pujaId, setPujaId] = useState("");
  const [qDraft, setQDraft] = useState("");
  const [q, setQ] = useState("");
  const valid = rangeProblem(range) === null;

  const loadPujas = useCallback(() => api.pujas.list(), [api]);
  const pujas = useLoad(loadPujas);

  const fetchPage = useCallback(
    (cursor: string | null) =>
      valid
        ? api.bookings.list({
            status,
            pujaId: pujaId || undefined,
            from: range.from,
            to: range.to,
            q,
            cursor,
          })
        : Promise.resolve({ items: [], nextCursor: null }),
    [api, status, pujaId, range, q, valid],
  );
  const list = usePaged(fetchPage);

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
            filename={exportFilename(me.temple.slug, "bookings", range)}
            fetchBlob={() => api.exportCsv(exportPath("bookings", range))}
          />
        ) : null
      }
    >
      <div className="flex flex-col gap-6">
        <DateRangePicker value={range} onChange={setRange} />
        <form
          onSubmit={search}
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
          role="search"
          aria-label={t("filters")}
        >
          <Field label={t("status")}>
            {(p) => (
              <Select
                {...p}
                value={status}
                onChange={(e) => setStatus(e.target.value as TempleBookingStatus | "")}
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
          <Field label={t("puja")}>
            {(p) => (
              <Select {...p} value={pujaId} onChange={(e) => setPujaId(e.target.value)}>
                <option value="">{t("any")}</option>
                {pujas.state.status === "ready"
                  ? pujas.state.data.items.map((x) => (
                      <option key={x.id} value={x.id}>
                        {locale === "hi" && x.nameHi ? x.nameHi : x.name}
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
                    <BookingRow row={row} />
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
