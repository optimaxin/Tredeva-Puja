"use client";

import { useLocale, useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { PanditShell } from "@/components/pandit/pandit-shell";
import { Tabs } from "@/components/phase9/tabs";
import { labelOr } from "@/components/phase9/labels";
import { ListFrame } from "@/components/phase9/list-frame";
import { usePagedList } from "@/components/phase9/use-paged-list";
import {
  panditEarningsApi,
  type EarningStatus,
  type PanditEarnings,
  type PanditEarningsApi,
  type PanditEarningItem,
  type PanditPayoutItem,
  type PayoutStatus,
} from "@/lib/api/payouts";
import { formatMoney } from "@/lib/bookings/money";
import { formatDateTimeIst } from "@/lib/bookings/time";

type Api = Pick<PanditEarningsApi, "earnings" | "payouts">;

const EARNING_TONE: Record<EarningStatus, "success" | "warning" | "error" | "neutral"> = {
  held: "warning",
  payable: "warning",
  batched: "warning",
  paid: "success",
  failed: "error",
  cancelled: "neutral",
};
const PAYOUT_TONE: Record<PayoutStatus, "success" | "warning" | "error" | "neutral"> = {
  scheduled: "warning",
  sending: "warning",
  queued: "warning",
  processing: "warning",
  processed: "success",
  failed: "error",
  reversed: "error",
  cancelled: "neutral",
};

function Totals({ data }: { data: PanditEarnings | null }) {
  const t = useTranslations("panditEarnings");
  const locale = useLocale();
  const cells = [
    {
      key: "pending",
      value: data ? formatMoney(data.pendingPaise) : "…",
      note: t("pendingNote"),
    },
    { key: "paid", value: data ? formatMoney(data.paidPaise) : "…", note: t("paidNote") },
    {
      key: "deductions",
      value: data ? formatMoney(data.deductionsOpenPaise) : "…",
      note: t("deductionsNote"),
    },
  ];
  return (
    <div className="flex flex-col gap-4" data-testid="earnings-totals">
      <div className="grid gap-4 sm:grid-cols-3">
        {cells.map((c) => (
          <Card key={c.key} variant="cream" className="flex flex-col gap-1">
            <p className="type-label text-ctx-muted">
              {t(`totals.${c.key}` as "totals.pending")}
            </p>
            <p className="type-h2 text-ctx-heading" data-testid={`total-${c.key}`}>
              {c.value}
            </p>
            <p className="type-body-sm text-ctx-body">{c.note}</p>
          </Card>
        ))}
      </div>
      {data ? (
        <p className="type-body-sm text-ctx-muted">
          {t("nextBatch", { date: formatDateTimeIst(data.nextBatchAt, locale) })}
        </p>
      ) : null}
    </div>
  );
}

function EarningsList({ api }: { api: Pick<PanditEarningsApi, "earnings"> }) {
  const t = useTranslations("panditEarnings");
  const locale = useLocale();
  const list = usePagedList<PanditEarningItem, PanditEarnings>("earnings", (cursor) =>
    api.earnings({ cursor }),
  );
  return (
    <div className="flex flex-col gap-6">
      <Totals data={list.head} />
      <ListFrame
        state={list.state}
        retry={list.retry}
        more={list.more}
        moreBusy={list.moreBusy}
        moreError={list.moreError}
        empty={t("empty")}
        render={(items) => (
          <ul className="flex flex-col gap-3" data-testid="earnings-list">
            {items.map((e) => (
              <li key={e.id}>
                <Card
                  className="flex flex-wrap items-center justify-between gap-3"
                  data-testid={`earning-${e.id}`}
                >
                  <div className="min-w-0">
                    <p className="type-label [overflow-wrap:anywhere] text-ctx-heading">
                      {e.kind === "bonus"
                        ? t("bonus")
                        : [e.pujaName, e.bookingCode].filter(Boolean).join(" · ") ||
                          t("earning")}
                    </p>
                    <p className="type-body-sm text-ctx-muted">
                      {e.status === "held"
                        ? t("payableFrom", {
                            date: formatDateTimeIst(e.payableAt, locale),
                          })
                        : formatDateTimeIst(e.createdAt, locale)}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="type-label text-ctx-heading">
                      {formatMoney(e.amountPaise)}
                    </span>
                    <Badge variant={EARNING_TONE[e.status] ?? "neutral"}>
                      {labelOr(t, `status.${e.status}`, e.status)}
                    </Badge>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        )}
      />
    </div>
  );
}

function PayoutsList({ api }: { api: Pick<PanditEarningsApi, "payouts"> }) {
  const t = useTranslations("panditEarnings");
  const locale = useLocale();
  const list = usePagedList<PanditPayoutItem>("payouts", (cursor) =>
    api.payouts({ cursor }),
  );
  return (
    <ListFrame
      state={list.state}
      retry={list.retry}
      more={list.more}
      moreBusy={list.moreBusy}
      moreError={list.moreError}
      empty={t("payoutsEmpty")}
      render={(items) => (
        <ul className="flex flex-col gap-3" data-testid="payouts-list">
          {items.map((p) => (
            <li key={p.id}>
              <Card className="flex flex-col gap-2" data-testid={`payout-${p.id}`}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="type-label text-ctx-heading">
                    {t("net", { amount: formatMoney(p.netPaise) })}
                  </p>
                  <Badge variant={PAYOUT_TONE[p.status] ?? "neutral"}>
                    {labelOr(t, `payoutStatus.${p.status}`, p.status)}
                  </Badge>
                </div>
                <p className="type-body-sm text-ctx-body">
                  {t("gross", { amount: formatMoney(p.grossPaise) })}
                  {p.deductedPaise > 0
                    ? ` · ${t("deducted", { amount: formatMoney(p.deductedPaise) })}`
                    : ""}
                </p>
                <p className="type-body-sm text-ctx-muted">
                  {formatDateTimeIst(p.createdAt, locale)}
                  {p.utr ? ` · ${t("utr", { utr: p.utr })}` : ""}
                </p>
              </Card>
            </li>
          ))}
        </ul>
      )}
    />
  );
}

/** /pandit/earnings: pending vs paid, each earning with its status, and the payouts. Never any customer data. */
export function EarningsView({ api = panditEarningsApi }: { api?: Api }) {
  const t = useTranslations("panditEarnings");
  return (
    <PanditShell title={t("title")} lead={t("lead")}>
      <Tabs
        label={t("tabs.label")}
        tabs={[
          {
            key: "earnings",
            label: t("tabs.earnings"),
            render: () => <EarningsList api={api} />,
          },
          {
            key: "payouts",
            label: t("tabs.payouts"),
            render: () => <PayoutsList api={api} />,
          },
        ]}
      />
    </PanditShell>
  );
}
