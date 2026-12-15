"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useResource } from "@/components/account/use-resource";
import { labelOr } from "@/components/phase9/labels";
import { ListFrame } from "@/components/phase9/list-frame";
import { ReasonAction } from "@/components/phase9/reason-action";
import { usePagedList } from "@/components/phase9/use-paged-list";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Select } from "@/components/ui/field";
import {
  BATCH_STATUSES,
  type AdminPayoutsApi,
  type BatchDetail,
  type BatchStatus,
  type PayoutBatch,
} from "@/lib/api/payouts";
import { formatMoney } from "@/lib/bookings/money";
import { formatDateTimeIst } from "@/lib/bookings/time";
import { PayoutRow } from "./payouts-lists";

type Api = Pick<
  AdminPayoutsApi,
  "batches" | "buildBatch" | "batch" | "approve" | "cancel" | "retry"
>;

const TONE: Record<BatchStatus, "success" | "warning" | "neutral"> = {
  draft: "warning",
  approved: "warning",
  completed: "success",
  cancelled: "neutral",
};

function BatchPayouts({
  id,
  api,
}: {
  id: string;
  api: Pick<AdminPayoutsApi, "batch" | "retry">;
}) {
  const t = useTranslations("adminPayouts.batches");
  const describe = useIdentityErrorMessage();
  const load = useCallback(() => api.batch(id), [api, id]);
  const { state, reload, refresh } = useResource<BatchDetail>(load);
  if (state.status === "loading") return <ListSkeleton rows={1} label={t("loading")} />;
  if (state.status === "error")
    return (
      <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
        {describe(state.error)}
      </ErrorNotice>
    );
  if (state.data.payouts.length === 0)
    return <p className="type-body-sm text-ctx-muted">{t("noPayouts")}</p>;
  return (
    <ul className="flex flex-col gap-3" data-testid={`batch-payouts-${id}`}>
      {state.data.payouts.map((p) => (
        <li key={p.id}>
          <PayoutRow
            payout={p}
            api={api}
            onChanged={() => void refresh().catch(() => undefined)}
          />
        </li>
      ))}
    </ul>
  );
}

function BatchCard({
  batch,
  api,
  reload,
}: {
  batch: PayoutBatch;
  api: Api;
  reload: () => void;
}) {
  const t = useTranslations("adminPayouts.batches");
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  return (
    <Card className="flex flex-col gap-3" data-testid={`batch-${batch.id}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="type-label text-ctx-heading">{batch.batchKey}</p>
        <Badge variant={TONE[batch.status] ?? "neutral"}>
          {labelOr(t, `status.${batch.status}`, batch.status)}
        </Badge>
      </div>
      <p className="type-body text-ctx-body">
        {t("summary", {
          count: batch.payoutCount,
          total: formatMoney(batch.totalNetPaise),
        })}
      </p>
      <p className="type-body-sm text-ctx-muted">
        {t("created", { date: formatDateTimeIst(batch.createdAt, locale) })}
        {batch.approvedAt
          ? ` · ${t("approvedOn", { date: formatDateTimeIst(batch.approvedAt, locale) })}`
          : ""}
      </p>
      {batch.cancelReason ? (
        <p className="type-body-sm text-ctx-muted">
          {t("cancelledFor", { reason: batch.cancelReason })}
        </p>
      ) : null}
      <div className="flex flex-wrap items-start gap-2">
        <Button
          variant="secondary-light"
          size="sm"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? t("hideDetails") : t("showDetails")}
        </Button>
        {batch.status === "draft" ? (
          <>
            <ReasonAction
              label={t("approve")}
              submitLabel={t("approveSubmit")}
              reason="none"
              variant="primary-light"
              confirmText={t("approveConfirm", {
                count: batch.payoutCount,
                total: formatMoney(batch.totalNetPaise),
              })}
              onSubmit={async () => {
                await api.approve(batch.id);
                reload();
              }}
            />
            <ReasonAction
              label={t("cancel")}
              submitLabel={t("cancelSubmit")}
              reason="optional"
              reasonLabel={t("cancelReason")}
              maxLength={300}
              confirmText={t("cancelConfirm")}
              onSubmit={async (reason) => {
                await api.cancel(batch.id, reason);
                reload();
              }}
            />
          </>
        ) : null}
      </div>
      {open ? <BatchPayouts id={batch.id} api={api} /> : null}
    </Card>
  );
}

export function BatchesTab({ api }: { api: Api }) {
  const t = useTranslations("adminPayouts.batches");
  const [status, setStatus] = useState<BatchStatus | "">("");
  const list = usePagedList<PayoutBatch>(status, (cursor) =>
    api.batches({ status: status || undefined, cursor }),
  );
  return (
    <div className="flex flex-col gap-6">
      <Card className="flex flex-col gap-3" data-testid="build-batch">
        <h2 className="type-h3 text-ctx-heading">{t("buildTitle")}</h2>
        <p className="type-body-sm text-ctx-body">{t("buildBody")}</p>
        <div>
          <ReasonAction
            label={t("build")}
            reason="none"
            variant="primary-light"
            confirmText={t("buildConfirm")}
            onSubmit={async () => {
              await api.buildBatch();
              list.reload();
            }}
          />
        </div>
      </Card>
      <Field label={t("filter")} className="max-w-xs">
        {(p) => (
          <Select
            {...p}
            value={status}
            onChange={(e) => setStatus(e.target.value as BatchStatus | "")}
          >
            <option value="">{t("any")}</option>
            {BATCH_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`status.${s}`)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <ListFrame
        state={list.state}
        retry={list.retry}
        more={list.more}
        moreBusy={list.moreBusy}
        moreError={list.moreError}
        empty={t("empty")}
        render={(items) => (
          <ul className="flex flex-col gap-3" data-testid="batches-list">
            {items.map((b) => (
              <li key={b.id}>
                <BatchCard batch={b} api={api} reload={list.reload} />
              </li>
            ))}
          </ul>
        )}
      />
    </div>
  );
}
