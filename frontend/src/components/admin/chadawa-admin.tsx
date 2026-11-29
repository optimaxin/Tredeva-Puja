"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  SuccessNotice,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Select, Textarea } from "@/components/ui/field";
import { Link } from "@/i18n/navigation";
import {
  adminTemplesApi as defaultApi,
  type AdminTemplesApi,
} from "@/lib/api/admin-temples";
import { newIdempotencyKey } from "@/lib/bookings/idempotency";
import { formatMoney } from "@/lib/bookings/money";
import { formatDateTimeIst } from "@/lib/bookings/time";
import { readNames } from "@/lib/temples/sankalp";
import type { AdminChadawaRow, ChadawaStatus, TransferStatus } from "@/lib/temples/types";
import { useSession } from "@/lib/session";
import { hasPermission } from "@/lib/permissions";

const STATUSES: ChadawaStatus[] = ["created", "paid", "failed", "refunded"];

type Api = Pick<AdminTemplesApi, "lookup" | "chadawa">;
type ListState =
  | { status: "loading" }
  | { status: "ready"; items: AdminChadawaRow[]; nextCursor: string | null }
  | { status: "error"; error: unknown };

const TRANSFER_VARIANT: Record<
  TransferStatus,
  "success" | "warning" | "error" | "neutral"
> = {
  processed: "success",
  pending: "warning",
  failed: "error",
  reversed: "neutral",
};

function Row({
  row,
  api,
  onDone,
}: {
  row: AdminChadawaRow;
  api: Api;
  onDone: (message: string) => void;
}) {
  const t = useTranslations("adminTemples.chadawa");
  const ts = useTranslations("chadawa.status");
  const tt = useTranslations("adminTemples.chadawa.transfer");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const [refunding, setRefunding] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<"refund" | "resend" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const names = readNames(row.sankalpNames);
  // One key per attempt: a double click replays; after a failure the next try is a new attempt.
  const refundKey = useRef(newIdempotencyKey());

  async function run(kind: "refund" | "resend") {
    setBusy(kind);
    setError(null);
    try {
      if (kind === "refund")
        await api.chadawa.refund(row.id, reason.trim(), refundKey.current);
      else await api.chadawa.resendReceipt(row.id);
      onDone(t(kind === "refund" ? "refunded" : "resent", { reference: row.reference }));
    } catch (e) {
      // TRANSFER_REVERSAL_FAILED: nothing was refunded; the message says so.
      setError(describe(e));
      refundKey.current = newIdempotencyKey();
      setBusy(null);
    }
  }

  return (
    <Card className="flex flex-col gap-3" data-testid={`chadawa-${row.id}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="type-h3 text-ctx-heading">{row.reference}</h2>
        <div className="flex flex-wrap gap-2">
          <Badge
            variant={
              row.status === "paid"
                ? "success"
                : row.status === "failed"
                  ? "error"
                  : "neutral"
            }
          >
            {ts(row.status)}
          </Badge>
          <Badge variant={TRANSFER_VARIANT[row.transfer.status] ?? "neutral"}>
            {tt(row.transfer.status)}
          </Badge>
        </div>
      </div>
      <p className="type-body-sm text-ctx-muted">
        {row.temple.name} · {row.offering.name} ·{" "}
        {formatDateTimeIst(row.paidAt ?? row.createdAt, locale)}
      </p>
      <dl className="grid gap-1 type-body-sm text-ctx-body">
        <div className="flex justify-between gap-4">
          <dt>{t("offering")}</dt>
          <dd className="font-ui tabular-nums">{formatMoney(row.offeringPaise)}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt>{t("fee")}</dt>
          <dd className="font-ui tabular-nums">{formatMoney(row.feePaise)}</dd>
        </div>
        <div className="flex justify-between gap-4 font-medium text-ctx-heading">
          <dt>{t("total")}</dt>
          <dd className="font-ui tabular-nums">{formatMoney(row.totalPaise)}</dd>
        </div>
      </dl>
      {names.length > 0 ? (
        <p className="type-body-sm text-ctx-body">
          {t("names", { names: names.join(", ") })}
        </p>
      ) : null}
      <p className="type-body-sm text-ctx-muted" data-testid={`receipt-state-${row.id}`}>
        {row.receiptEmailedAt
          ? t("receiptEmailed", {
              when: formatDateTimeIst(row.receiptEmailedAt, locale),
            })
          : row.receipt.available
            ? t("receiptNotEmailed")
            : t("receiptNone")}
      </p>
      {row.refund.error ? (
        <p
          role="alert"
          className="type-body-sm text-error-ink"
          data-testid={`refund-error-${row.id}`}
        >
          {t("refundError", { why: row.refund.error })}
        </p>
      ) : null}
      {row.refund.reason ? (
        <p className="type-body-sm text-ctx-muted">
          {t("refundReason", { reason: row.refund.reason })}
        </p>
      ) : null}
      {refunding ? (
        <Field label={t("reasonLabel")} hint={t("reasonHint")} required>
          {(p) => (
            <Textarea
              {...p}
              value={reason}
              maxLength={500}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
        </Field>
      ) : null}
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      {row.status === "paid" || row.status === "refunded" ? (
        <div className="flex flex-col gap-3 sm:flex-row">
          {row.status === "paid" ? (
            refunding ? (
              <>
                <Button
                  variant="primary-light"
                  size="sm"
                  disabled={busy !== null || reason.trim() === ""}
                  loading={busy === "refund"}
                  loadingLabel={t("working")}
                  onClick={() => void run("refund")}
                >
                  {t("confirmRefund")}
                </Button>
                <Button
                  variant="secondary-light"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => setRefunding(false)}
                >
                  {t("back")}
                </Button>
              </>
            ) : (
              <Button
                variant="secondary-light"
                size="sm"
                onClick={() => setRefunding(true)}
              >
                {t("refund")}
              </Button>
            )
          ) : null}
          {!refunding && row.status === "paid" ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={busy !== null}
              loading={busy === "resend"}
              loadingLabel={t("working")}
              onClick={() => void run("resend")}
            >
              {t("resend")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}

/** /admin/chadawa: chadawa transactions with refund (reversal first) and receipt resend (`chadawa.manage`). */
export function ChadawaAdmin({ api = defaultApi }: { api?: Api }) {
  const t = useTranslations("adminTemples.chadawa");
  const ts = useTranslations("chadawa.status");
  const describe = useIdentityErrorMessage();
  const { permissions } = useSession();
  const canConfig = hasPermission(permissions, "temples.manage");
  const [temple, setTemple] = useState("");
  const [status, setStatus] = useState<ChadawaStatus | "">("");
  const [temples, setTemples] = useState<{ id: string; name: string }[]>([]);
  const [state, setState] = useState<ListState>({ status: "loading" });
  const [version, setVersion] = useState(0);
  const [moreBusy, setMoreBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    // Read-only temple names for the filter (allowed with any of the three temple permissions).
    api.lookup().then(
      (p) => !cancelled && setTemples(p.items),
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [api]);

  useEffect(() => {
    let cancelled = false;
    api.chadawa.list({ temple: temple || undefined, status: status || undefined }).then(
      (page) =>
        !cancelled &&
        setState({ status: "ready", items: page.items, nextCursor: page.nextCursor }),
      (error: unknown) => !cancelled && setState({ status: "error", error }),
    );
    return () => {
      cancelled = true;
    };
  }, [api, temple, status, version]);

  async function loadMore() {
    if (state.status !== "ready" || !state.nextCursor) return;
    setMoreBusy(true);
    try {
      const page = await api.chadawa.list({
        temple: temple || undefined,
        status: status || undefined,
        cursor: state.nextCursor,
      });
      setState({
        status: "ready",
        items: [...state.items, ...page.items],
        nextCursor: page.nextCursor,
      });
    } catch (error) {
      setState({ status: "error", error });
    } finally {
      setMoreBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="type-h1 text-ctx-heading">{t("title")}</h1>
          <p className="mt-3 max-w-2xl type-lead text-ctx-body">{t("lead")}</p>
        </div>
        {canConfig ? (
          <Button asChild variant="secondary-light">
            <Link href="/admin/chadawa/config">{t("configLink")}</Link>
          </Button>
        ) : null}
      </header>
      <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
        <Field label={t("templeFilter")}>
          {(p) => (
            <Select
              {...p}
              value={temple}
              onChange={(e) => {
                setState({ status: "loading" });
                setTemple(e.target.value);
              }}
            >
              <option value="">{t("allTemples")}</option>
              {temples.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t("statusFilter")}>
          {(p) => (
            <Select
              {...p}
              value={status}
              onChange={(e) => {
                setState({ status: "loading" });
                setStatus((e.target.value as ChadawaStatus) || "");
              }}
            >
              <option value="">{t("allStatuses")}</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {ts(s)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <SuccessNotice message={notice} />
      {state.status === "loading" ? <ListSkeleton label={t("loading")} /> : null}
      {state.status === "error" ? (
        <ErrorNotice
          onRetry={() => {
            setState({ status: "loading" });
            setVersion((n) => n + 1);
          }}
          retryLabel={t("retry")}
        >
          {t("loadError")} {describe(state.error)}
        </ErrorNotice>
      ) : null}
      {state.status === "ready" && state.items.length === 0 ? (
        <Card variant="cream" data-testid="chadawa-empty">
          <p className="type-body text-ctx-body">{t("empty")}</p>
        </Card>
      ) : null}
      {state.status === "ready" ? (
        <ul className="flex max-w-3xl flex-col gap-4">
          {state.items.map((r) => (
            <li key={r.id}>
              <Row
                row={r}
                api={api}
                onDone={(message) => {
                  setNotice(message);
                  setVersion((n) => n + 1);
                }}
              />
            </li>
          ))}
        </ul>
      ) : null}
      {state.status === "ready" && state.nextCursor ? (
        <Button
          variant="secondary-light"
          className="self-start"
          onClick={() => void loadMore()}
          loading={moreBusy}
          loadingLabel={t("loading")}
        >
          {t("loadMore")}
        </Button>
      ) : null}
    </div>
  );
}
