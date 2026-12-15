"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { labelOr, UUID_RE } from "@/components/phase9/labels";
import { ListFrame } from "@/components/phase9/list-frame";
import { ReasonAction } from "@/components/phase9/reason-action";
import { shortId } from "@/components/phase9/short-id";
import { usePagedList } from "@/components/phase9/use-paged-list";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/field";
import {
  DEDUCTION_STATUSES,
  EARNING_STATUSES,
  PAYOUT_STATUSES,
  type AdminEarning,
  type AdminPayoutsApi,
  type Deduction,
  type DeductionStatus,
  type EarningKind,
  type EarningStatus,
  type LedgerBalance,
  type LedgerEntry,
  type Payout,
  type PayoutStatus,
} from "@/lib/api/payouts";
import { formatMoney } from "@/lib/bookings/money";
import { formatDateTimeIst } from "@/lib/bookings/time";
import { useCallback } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useResource } from "@/components/account/use-resource";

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

/** A failed payout, or one stuck in `sending`, can be retried (backend `payoutNotRetryable`). */
export const isRetryable = (status: PayoutStatus): boolean =>
  status === "failed" || status === "sending";

export function PayoutRow({
  payout,
  api,
  onChanged,
}: {
  payout: Payout;
  api: Pick<AdminPayoutsApi, "retry">;
  onChanged: () => void;
}) {
  const t = useTranslations("adminPayouts");
  const locale = useLocale();
  return (
    <Card className="flex flex-col gap-2" data-testid={`payout-${payout.id}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="type-label text-ctx-heading">
          {t("payouts.row", {
            pandit: shortId(payout.panditId),
            net: formatMoney(payout.netPaise),
          })}
        </p>
        <Badge variant={PAYOUT_TONE[payout.status] ?? "neutral"}>
          {labelOr(t, `payoutStatus.${payout.status}`, payout.status)}
        </Badge>
      </div>
      <p className="type-body-sm text-ctx-body">
        {t("payouts.amounts", {
          gross: formatMoney(payout.grossPaise),
          deducted: formatMoney(payout.deductedPaise),
        })}
        {payout.utr ? ` · ${t("payouts.utr", { utr: payout.utr })}` : ""}
      </p>
      {payout.failureReason ? (
        <p className="type-body-sm [overflow-wrap:anywhere] text-error-ink">
          {payout.failureReason}
        </p>
      ) : null}
      <p className="type-body-sm text-ctx-muted">
        {formatDateTimeIst(payout.createdAt, locale)} ·{" "}
        {t("payouts.provider", { provider: payout.provider })}
      </p>
      {isRetryable(payout.status) ? (
        <div>
          <ReasonAction
            label={t("payouts.retry")}
            reason="none"
            confirmText={
              payout.status === "failed"
                ? t("payouts.retryFailedConfirm")
                : t("payouts.retrySendingConfirm")
            }
            onSubmit={async () => {
              await api.retry(payout.id);
              onChanged();
            }}
          />
        </div>
      ) : null}
    </Card>
  );
}

export function PayoutsTab({ api }: { api: Pick<AdminPayoutsApi, "payouts" | "retry"> }) {
  const t = useTranslations("adminPayouts");
  const [status, setStatus] = useState<PayoutStatus | "">("");
  const list = usePagedList<Payout>(status, (cursor) =>
    api.payouts({ status: status || undefined, cursor }),
  );
  return (
    <div className="flex flex-col gap-6">
      <Field label={t("filter.status")} className="max-w-xs">
        {(p) => (
          <Select
            {...p}
            value={status}
            onChange={(e) => setStatus(e.target.value as PayoutStatus | "")}
          >
            <option value="">{t("filter.any")}</option>
            {PAYOUT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`payoutStatus.${s}`)}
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
        empty={t("payouts.empty")}
        render={(items) => (
          <ul className="flex flex-col gap-3" data-testid="payouts-list">
            {items.map((p) => (
              <li key={p.id}>
                <PayoutRow payout={p} api={api} onChanged={list.reload} />
              </li>
            ))}
          </ul>
        )}
      />
    </div>
  );
}

export function EarningsTab({ api }: { api: Pick<AdminPayoutsApi, "earnings"> }) {
  const t = useTranslations("adminPayouts");
  const locale = useLocale();
  const [status, setStatus] = useState<EarningStatus | "">("");
  const [kind, setKind] = useState<EarningKind | "">("");
  const [pandit, setPandit] = useState("");
  const panditOk = pandit.trim() === "" || UUID_RE.test(pandit.trim());
  const panditId = panditOk && pandit.trim() ? pandit.trim() : undefined;
  const list = usePagedList<AdminEarning>(
    `${status}|${kind}|${panditId ?? ""}`,
    (cursor) =>
      api.earnings({
        status: status || undefined,
        kind: kind || undefined,
        panditId,
        cursor,
      }),
  );
  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={t("filter.status")}>
          {(p) => (
            <Select
              {...p}
              value={status}
              onChange={(e) => setStatus(e.target.value as EarningStatus | "")}
            >
              <option value="">{t("filter.any")}</option>
              {EARNING_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`earningStatus.${s}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t("filter.kind")}>
          {(p) => (
            <Select
              {...p}
              value={kind}
              onChange={(e) => setKind(e.target.value as EarningKind | "")}
            >
              <option value="">{t("filter.any")}</option>
              <option value="earning">{t("earnings.kind.earning")}</option>
              <option value="bonus">{t("earnings.kind.bonus")}</option>
            </Select>
          )}
        </Field>
        <Field
          label={t("filter.pandit")}
          error={panditOk ? undefined : t("filter.panditProblem")}
        >
          {(p) => (
            <Input {...p} value={pandit} onChange={(e) => setPandit(e.target.value)} />
          )}
        </Field>
      </div>
      <ListFrame
        state={list.state}
        retry={list.retry}
        more={list.more}
        moreBusy={list.moreBusy}
        moreError={list.moreError}
        empty={t("earnings.empty")}
        render={(items) => (
          <ul className="flex flex-col gap-3" data-testid="admin-earnings-list">
            {items.map((e) => (
              <li key={e.id}>
                <Card className="flex flex-col gap-1" data-testid={`earning-${e.id}`}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="type-label [overflow-wrap:anywhere] text-ctx-heading">
                      {e.kind === "bonus"
                        ? t("earnings.kind.bonus")
                        : [e.pujaName, e.bookingCode].filter(Boolean).join(" · ")}{" "}
                      · {formatMoney(e.amountPaise)}
                    </p>
                    <Badge
                      variant={
                        e.status === "paid"
                          ? "success"
                          : e.status === "failed"
                            ? "error"
                            : "neutral"
                      }
                    >
                      {labelOr(t, `earningStatus.${e.status}`, e.status)}
                    </Badge>
                  </div>
                  <p className="type-body-sm text-ctx-body">
                    {t("earnings.pandit", { pandit: shortId(e.panditId) })}
                    {e.taxablePaise !== null && e.shareBps !== null
                      ? ` · ${t("earnings.basis", {
                          taxable: formatMoney(e.taxablePaise),
                          percent: e.shareBps / 100,
                          version: e.configVersion ?? 0,
                        })}`
                      : ""}
                  </p>
                  <p className="type-body-sm text-ctx-muted">
                    {t("earnings.payableAt", {
                      date: formatDateTimeIst(e.payableAt, locale),
                    })}
                  </p>
                </Card>
              </li>
            ))}
          </ul>
        )}
      />
    </div>
  );
}

export function DeductionsTab({
  api,
}: {
  api: Pick<AdminPayoutsApi, "deductions" | "waive">;
}) {
  const t = useTranslations("adminPayouts");
  const locale = useLocale();
  const [status, setStatus] = useState<DeductionStatus | "">("open");
  const list = usePagedList<Deduction>(status, (cursor) =>
    api.deductions({ status: status || undefined, cursor }),
  );
  return (
    <div className="flex flex-col gap-6">
      <Field label={t("filter.status")} className="max-w-xs">
        {(p) => (
          <Select
            {...p}
            value={status}
            onChange={(e) => setStatus(e.target.value as DeductionStatus | "")}
          >
            <option value="">{t("filter.any")}</option>
            {DEDUCTION_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`deductionStatus.${s}`)}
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
        empty={t("deductions.empty")}
        render={(items) => (
          <ul className="flex flex-col gap-3" data-testid="deductions-list">
            {items.map((d) => (
              <li key={d.id}>
                <Card className="flex flex-col gap-2" data-testid={`deduction-${d.id}`}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="type-label text-ctx-heading">
                      {labelOr(t, `deductions.reason.${d.reason}`, d.reason)} ·{" "}
                      {formatMoney(d.amountPaise)}
                    </p>
                    <Badge
                      variant={
                        d.status === "open"
                          ? "warning"
                          : d.status === "recovered"
                            ? "success"
                            : "neutral"
                      }
                    >
                      {labelOr(t, `deductionStatus.${d.status}`, d.status)}
                    </Badge>
                  </div>
                  <p className="type-body-sm text-ctx-body">
                    {t("deductions.detail", {
                      pandit: shortId(d.panditId),
                      recovered: formatMoney(d.recoveredPaise),
                      date: formatDateTimeIst(d.createdAt, locale),
                    })}
                  </p>
                  {d.waiveReason ? (
                    <p className="type-body-sm text-ctx-muted">
                      {t("deductions.waivedFor", { reason: d.waiveReason })}
                    </p>
                  ) : null}
                  {d.status === "open" ? (
                    <div>
                      <ReasonAction
                        label={t("deductions.waive")}
                        reasonLabel={t("deductions.waiveReason")}
                        confirmText={t("deductions.waiveConfirm")}
                        maxLength={300}
                        onSubmit={async (reason) => {
                          await api.waive(d.id, reason);
                          list.reload();
                        }}
                      />
                    </div>
                  ) : null}
                </Card>
              </li>
            ))}
          </ul>
        )}
      />
    </div>
  );
}

function BalanceCard({ balance }: { balance: LedgerBalance }) {
  const t = useTranslations("adminPayouts.ledger");
  return (
    <Card className="flex flex-col gap-3" data-testid="ledger-balance">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="type-h3 text-ctx-heading">{t("balanceTitle")}</h2>
        <Badge variant={balance.balanced ? "success" : "error"}>
          {balance.balanced ? t("balanced") : t("unbalanced")}
        </Badge>
      </div>
      <p className="type-body-sm text-ctx-body">
        {t("totals", {
          debit: formatMoney(balance.totalDebitPaise),
          credit: formatMoney(balance.totalCreditPaise),
        })}
      </p>
      <ul className="flex flex-col gap-1 type-body-sm text-ctx-body">
        {balance.accounts.map((a) => (
          <li key={a.account} className="flex flex-wrap justify-between gap-2">
            <span>{labelOr(t, `accounts.${a.account}`, a.account)}</span>
            <span>{formatMoney(a.balancePaise)}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function LedgerTab({
  api,
}: {
  api: Pick<AdminPayoutsApi, "ledger" | "ledgerBalance">;
}) {
  const t = useTranslations("adminPayouts.ledger");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const loadBalance = useCallback(() => api.ledgerBalance(), [api]);
  const { state: balance, reload } = useResource<LedgerBalance>(loadBalance);
  const [account, setAccount] = useState("");
  const list = usePagedList<LedgerEntry>(account.trim(), (cursor) =>
    api.ledger({ account: account.trim() || undefined, cursor }),
  );
  return (
    <div className="flex flex-col gap-6">
      {balance.status === "loading" ? (
        <ListSkeleton rows={1} label={t("loading")} />
      ) : null}
      {balance.status === "error" ? (
        <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
          {describe(balance.error)}
        </ErrorNotice>
      ) : null}
      {balance.status === "ready" ? <BalanceCard balance={balance.data} /> : null}
      <Field label={t("account")} hint={t("accountHint")} className="max-w-sm">
        {(p) => (
          <Input {...p} value={account} onChange={(e) => setAccount(e.target.value)} />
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
          <ul className="flex flex-col gap-2" data-testid="ledger-list">
            {items.map((e) => (
              <li key={e.id}>
                <Card className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="type-label [overflow-wrap:anywhere] text-ctx-heading">
                      {e.account}
                    </p>
                    <p className="type-body-sm text-ctx-muted">
                      {e.refType} · {shortId(e.refId)} ·{" "}
                      {formatDateTimeIst(e.createdAt, locale)}
                    </p>
                  </div>
                  <p className="type-label text-ctx-heading">
                    {e.debitPaise > 0
                      ? t("debit", { amount: formatMoney(e.debitPaise) })
                      : t("credit", { amount: formatMoney(e.creditPaise) })}
                  </p>
                </Card>
              </li>
            ))}
          </ul>
        )}
      />
    </div>
  );
}
