"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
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
import {
  adminTemplesApi as defaultApi,
  type AdminTemplesApi,
} from "@/lib/api/admin-temples";
import { isIdentityApiError } from "@/lib/api/identity";
import { newIdempotencyKey } from "@/lib/bookings/idempotency";
import { formatMoney } from "@/lib/bookings/money";
import { formatDateTimeIst } from "@/lib/bookings/time";
import type {
  AdminTempleBooking,
  TempleBookingStatus,
  TransferStatus,
} from "@/lib/temples/types";

const STATUSES: TempleBookingStatus[] = [
  "held",
  "confirmed",
  "cancelled",
  "refunded",
  "expired",
];

type Api = Pick<AdminTemplesApi, "lookup" | "bookings">;
type ListState =
  | { status: "loading" }
  | { status: "ready"; items: AdminTempleBooking[]; nextCursor: string | null }
  | { status: "error"; error: unknown };

const STATUS_VARIANT: Record<
  TempleBookingStatus,
  "success" | "warning" | "error" | "neutral"
> = {
  confirmed: "success",
  held: "warning",
  cancelled: "neutral",
  refunded: "neutral",
  expired: "neutral",
};

const TRANSFER_VARIANT: Record<
  TransferStatus,
  "success" | "warning" | "error" | "neutral"
> = {
  processed: "success",
  pending: "warning",
  failed: "error",
  reversed: "neutral",
};

/** Codes that mean the booking is no longer in the state the row showed: reload the list. */
const STALE_CODES = new Set(["BOOKING_NOT_CANCELLABLE", "BOOKING_NOT_REFUNDABLE"]);

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4">
      <dt className="text-ctx-muted">{label}</dt>
      <dd className="min-w-0 font-ui [overflow-wrap:anywhere] sm:text-right">
        {children}
      </dd>
    </div>
  );
}

function Row({
  row,
  api,
  onDone,
  onStale,
}: {
  row: AdminTempleBooking;
  api: Api;
  onDone: (message: string) => void;
  onStale: () => void;
}) {
  const t = useTranslations("adminTemples.bookings");
  const ts = useTranslations("temples.bookingStatus");
  const tm = useTranslations("temples.modes");
  const tt = useTranslations("adminTemples.chadawa.transfer");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const detailId = useId();
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState<"cancel" | "refund" | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One key per refund attempt: a double click replays; after a failure the next try is a new attempt.
  const refundKey = useRef(newIdempotencyKey());

  const canCancel = row.status === "held";
  const canRefund = row.status === "confirmed";
  const hasMoney = row.status === "confirmed" || row.status === "refunded";
  const showTransfer = hasMoney || row.transfer.status !== "pending";
  const problem = Boolean(row.transfer.error || row.refund.error);

  function choose(next: "cancel" | "refund" | null) {
    setAction(next);
    setReason("");
    setError(null);
  }

  async function run() {
    if (!action) return;
    setBusy(true);
    setError(null);
    try {
      if (action === "cancel") await api.bookings.cancel(row.id, reason.trim());
      else await api.bookings.refund(row.id, reason.trim(), refundKey.current);
      const message = t(action === "cancel" ? "cancelled" : "refunded", {
        reference: row.reference,
      });
      setBusy(false);
      choose(null);
      onDone(message);
    } catch (e) {
      // TRANSFER_REVERSAL_FAILED: nothing was refunded; the message says so.
      setError(describe(e));
      refundKey.current = newIdempotencyKey();
      setBusy(false);
      if (isIdentityApiError(e) && STALE_CODES.has(e.code)) onStale();
    }
  }

  return (
    <Card
      className="flex min-w-0 flex-col gap-3"
      data-testid={`temple-booking-${row.id}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-2">
        <h2 className="type-h3 [overflow-wrap:anywhere] text-ctx-heading">
          {row.reference}
        </h2>
        <div className="flex flex-wrap gap-2">
          <Badge variant={STATUS_VARIANT[row.status] ?? "neutral"}>
            {ts(row.status)}
          </Badge>
          {showTransfer ? (
            <Badge variant={TRANSFER_VARIANT[row.transfer.status] ?? "neutral"}>
              {tt(row.transfer.status)}
            </Badge>
          ) : null}
          {problem ? <Badge variant="error">{t("problem")}</Badge> : null}
        </div>
      </div>
      <p className="type-body-sm [overflow-wrap:anywhere] text-ctx-muted">
        {row.temple.name} · {row.puja.name}
      </p>
      <dl className="grid gap-1 type-body-sm text-ctx-body">
        <DetailRow label={t("slot")}>
          {t("slotTime", { when: formatDateTimeIst(row.slot.startsAt, locale) })}
        </DetailRow>
        <DetailRow label={t("mode")}>{tm(row.viewingMode)}</DetailRow>
        <DetailRow label={t("price")}>
          <span className="tabular-nums">{formatMoney(row.pricePaise)}</span>
        </DetailRow>
      </dl>
      {row.status === "held" && row.holdExpiresAt ? (
        <p className="type-body-sm text-ctx-muted">
          {t("heldUntil", { when: formatDateTimeIst(row.holdExpiresAt, locale) })}
        </p>
      ) : null}

      <Button
        variant="ghost"
        size="sm"
        className="self-start"
        aria-expanded={open}
        aria-controls={detailId}
        onClick={() => setOpen((v) => !v)}
      >
        {open ? t("hideDetails") : t("showDetails")}
      </Button>
      {open ? (
        <div
          id={detailId}
          className="flex flex-col gap-3"
          data-testid={`details-${row.id}`}
        >
          <dl className="grid gap-1 type-body-sm text-ctx-body">
            {row.sankalpNames ? (
              <DetailRow label={t("names")}>{row.sankalpNames}</DetailRow>
            ) : null}
            <DetailRow label={t("commission", { percent: row.commissionBps / 100 })}>
              <span className="tabular-nums">{formatMoney(row.commissionPaise)}</span>
            </DetailRow>
            <DetailRow label={t("toTemple")}>
              <span className="tabular-nums">
                {formatMoney(row.transfer.amountPaise)}
              </span>
            </DetailRow>
            {row.transfer.reversedPaise > 0 ? (
              <DetailRow label={t("reversed")}>
                <span className="tabular-nums">
                  {formatMoney(row.transfer.reversedPaise)}
                </span>
              </DetailRow>
            ) : null}
            {row.refund.refundedPaise > 0 ? (
              <DetailRow label={t("refundedAmount")}>
                <span className="tabular-nums">
                  {formatMoney(row.refund.refundedPaise)}
                </span>
              </DetailRow>
            ) : null}
            {row.capturedAt ? (
              <DetailRow label={t("paidAt")}>
                {formatDateTimeIst(row.capturedAt, locale)}
              </DetailRow>
            ) : null}
            {row.method ? <DetailRow label={t("method")}>{row.method}</DetailRow> : null}
            {row.providerOrderId ? (
              <DetailRow label={t("orderId")}>{row.providerOrderId}</DetailRow>
            ) : null}
            {row.providerPaymentId ? (
              <DetailRow label={t("paymentId")}>{row.providerPaymentId}</DetailRow>
            ) : null}
            {row.transfer.transferId ? (
              <DetailRow label={t("transferId")}>{row.transfer.transferId}</DetailRow>
            ) : null}
            {row.failureCode ? (
              <DetailRow label={t("failureCode")}>{row.failureCode}</DetailRow>
            ) : null}
            {row.cancelReason ? (
              <DetailRow label={t("cancelReason")}>{row.cancelReason}</DetailRow>
            ) : null}
            {row.refund.reason ? (
              <DetailRow label={t("refundReason")}>{row.refund.reason}</DetailRow>
            ) : null}
            {row.refund.refundedAt ? (
              <DetailRow label={t("refundedAt")}>
                {formatDateTimeIst(row.refund.refundedAt, locale)}
              </DetailRow>
            ) : null}
          </dl>
          {row.transfer.error ? (
            <p
              role="alert"
              className="type-body-sm [overflow-wrap:anywhere] text-error-ink"
              data-testid={`transfer-error-${row.id}`}
            >
              {t("transferError", { why: row.transfer.error })}
            </p>
          ) : null}
          {row.refund.error ? (
            <p
              role="alert"
              className="type-body-sm [overflow-wrap:anywhere] text-error-ink"
              data-testid={`refund-error-${row.id}`}
            >
              {t("refundError", { why: row.refund.error })}
            </p>
          ) : null}
          {!row.transfer.error && !row.refund.error ? (
            <p className="type-body-sm text-ctx-muted">{t("noErrors")}</p>
          ) : null}
        </div>
      ) : null}

      {action ? (
        <div className="flex flex-col gap-3" data-testid={`confirm-${row.id}`}>
          <p className="type-body-sm text-ctx-body">
            {action === "cancel"
              ? t("cancelConfirm")
              : t("refundConfirm", { amount: formatMoney(row.pricePaise) })}
          </p>
          <Field
            label={action === "cancel" ? t("cancelReasonLabel") : t("refundReasonLabel")}
            hint={t("reasonHint")}
            required
          >
            {(p) => (
              <Textarea
                {...p}
                value={reason}
                maxLength={500}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </Field>
        </div>
      ) : null}
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      {canCancel || canRefund ? (
        <div className="flex flex-col gap-3 sm:flex-row">
          {action ? (
            <>
              <Button
                variant="primary-light"
                size="sm"
                disabled={busy || reason.trim() === ""}
                loading={busy}
                loadingLabel={t("working")}
                onClick={() => void run()}
              >
                {action === "cancel" ? t("confirmCancel") : t("confirmRefund")}
              </Button>
              <Button
                variant="secondary-light"
                size="sm"
                disabled={busy}
                onClick={() => choose(null)}
              >
                {t("back")}
              </Button>
            </>
          ) : (
            <Button
              variant="secondary-light"
              size="sm"
              onClick={() => choose(canCancel ? "cancel" : "refund")}
            >
              {canCancel ? t("cancel") : t("refund")}
            </Button>
          )}
        </div>
      ) : null}
    </Card>
  );
}

/**
 * /admin/temple-bookings: temple puja bookings with the transfer and refund trail. Cancel is for unpaid holds
 * only; refund is for confirmed bookings and reverses the transfer to the temple first (`temples.manage`).
 */
export function TempleBookingsAdmin({ api = defaultApi }: { api?: Api }) {
  const t = useTranslations("adminTemples.bookings");
  const ts = useTranslations("temples.bookingStatus");
  const describe = useIdentityErrorMessage();
  const [temple, setTemple] = useState("");
  const [status, setStatus] = useState<TempleBookingStatus | "">("");
  const [temples, setTemples] = useState<{ id: string; name: string }[]>([]);
  const [state, setState] = useState<ListState>({ status: "loading" });
  const [version, setVersion] = useState(0);
  const [moreBusy, setMoreBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    // Read-only temple names for the filter.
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
    api.bookings.list({ temple: temple || undefined, status: status || undefined }).then(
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
      const page = await api.bookings.list({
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
    <div className="flex min-w-0 flex-col gap-6">
      <header>
        <h1 className="type-h1 text-ctx-heading">{t("title")}</h1>
        <p className="mt-3 max-w-2xl type-lead text-ctx-body">{t("lead")}</p>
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
                setStatus((e.target.value as TempleBookingStatus) || "");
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
        <Card variant="cream" data-testid="temple-bookings-empty">
          <p className="type-body text-ctx-body">{t("empty")}</p>
        </Card>
      ) : null}
      {state.status === "ready" ? (
        <ul className="flex max-w-3xl min-w-0 flex-col gap-4">
          {state.items.map((r) => (
            <li key={r.id} className="min-w-0">
              <Row
                row={r}
                api={api}
                onDone={(message) => {
                  setNotice(message);
                  setVersion((n) => n + 1);
                }}
                onStale={() => setVersion((n) => n + 1)}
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
