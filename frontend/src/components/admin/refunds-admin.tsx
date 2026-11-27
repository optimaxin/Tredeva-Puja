"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  SuccessNotice,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Select, Textarea } from "@/components/ui/field";
import {
  adminBookingsApi as defaultApi,
  isRefundStatus,
  REFUND_STATUSES,
  type AdminBookingsApi,
  type AdminRefund,
  type RefundStatus,
} from "@/lib/api/admin-bookings";
import { IdentityApiError } from "@/lib/api/identity";
import { formatMoney } from "@/lib/bookings/money";
import { formatDateTimeIst } from "@/lib/bookings/time";

type Api = Pick<AdminBookingsApi, "refunds">;
type Filter = RefundStatus | "";

/** Statuses an admin can decide on; everything else is shown for information. */
const isDecidable = (r: AdminRefund): boolean => r.status === "pending_approval";

function RefundCard({
  refund,
  api,
  onDone,
}: {
  refund: AdminRefund;
  api: Api;
  onDone: (message: string) => void;
}) {
  const t = useTranslations("admin.refunds");
  const ts = useTranslations("booking.refundStatus");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(kind: "approve" | "reject") {
    setBusy(kind);
    setError(null);
    try {
      if (kind === "approve") await api.refunds.approve(refund.id);
      else await api.refunds.reject(refund.id, reason.trim());
      onDone(
        t(kind === "approve" ? "approved" : "rejected", { code: refund.bookingCode }),
      );
    } catch (e) {
      setError(describe(e));
      setBusy(null);
    }
  }

  return (
    <Card className="flex flex-col gap-4" data-testid={`refund-${refund.id}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="type-h3 text-ctx-heading">{refund.bookingCode}</h2>
        <p className="type-numeral text-2xl text-ctx-heading">
          {formatMoney(refund.amountPaise)}
        </p>
      </div>
      <p className="type-body-sm text-ctx-muted">
        <span data-testid={`refund-status-${refund.id}`}>{ts(refund.status)}</span>
        {" · "}
        {t("requestedOn", { when: formatDateTimeIst(refund.createdAt, locale) })}
      </p>
      {refund.reason ? (
        <p className="type-body [overflow-wrap:anywhere] text-ctx-body">
          {refund.reason}
        </p>
      ) : null}
      {isDecidable(refund) && rejecting ? (
        <Field label={t("rejectReason")} required>
          {(p) => (
            <Textarea {...p} value={reason} onChange={(e) => setReason(e.target.value)} />
          )}
        </Field>
      ) : null}
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      {isDecidable(refund) ? (
        <div className="flex flex-col gap-3 sm:flex-row">
          {rejecting ? (
            <>
              <Button
                variant="primary-light"
                onClick={() => run("reject")}
                loading={busy === "reject"}
                loadingLabel={t("working")}
                disabled={busy !== null || reason.trim().length === 0}
              >
                {t("confirmReject")}
              </Button>
              <Button
                variant="secondary-light"
                onClick={() => setRejecting(false)}
                disabled={busy !== null}
              >
                {t("back")}
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="primary-light"
                onClick={() => run("approve")}
                loading={busy === "approve"}
                loadingLabel={t("working")}
                disabled={busy !== null}
              >
                {t("approve")}
              </Button>
              <Button
                variant="secondary-light"
                onClick={() => setRejecting(true)}
                disabled={busy !== null}
              >
                {t("reject")}
              </Button>
            </>
          )}
        </div>
      ) : null}
    </Card>
  );
}

/** Older servers answer 404 or 501 for the refund routes: show a calm note, not an error. */
export const isNotBuilt = (error: unknown): boolean =>
  error instanceof IdentityApiError && (error.status === 404 || error.status === 501);

type ListState =
  | { status: "loading" }
  | { status: "ready"; items: AdminRefund[]; nextCursor: string | null }
  | { status: "error"; error: unknown };

/** /admin/refunds: refunds above the approval threshold wait here for `bookings.refund`. */
export function RefundsAdmin({ api = defaultApi }: { api?: Api }) {
  const t = useTranslations("admin.refunds");
  const ts = useTranslations("booking.refundStatus");
  const describe = useIdentityErrorMessage();
  const [filter, setFilter] = useState<Filter>("pending_approval");
  const [state, setState] = useState<ListState>({ status: "loading" });
  const [version, setVersion] = useState(0);
  const [moreBusy, setMoreBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.refunds.list({ status: filter || undefined }).then(
      (page) =>
        !cancelled &&
        setState({ status: "ready", items: page.items, nextCursor: page.nextCursor }),
      (error: unknown) => !cancelled && setState({ status: "error", error }),
    );
    return () => {
      cancelled = true;
    };
  }, [api, filter, version]);

  const reload = () => {
    setState({ status: "loading" });
    setVersion((n) => n + 1);
  };

  async function loadMore() {
    if (state.status !== "ready" || !state.nextCursor) return;
    setMoreBusy(true);
    try {
      const page = await api.refunds.list({
        status: filter || undefined,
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

  const empty = filter === "pending_approval" ? t("empty") : t("emptyFiltered");
  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="type-h1 text-ctx-heading">{t("title")}</h1>
        <p className="mt-3 max-w-2xl type-lead text-ctx-body">{t("lead")}</p>
      </header>
      <div className="max-w-xs">
        <Field label={t("status")}>
          {(p) => (
            <Select
              {...p}
              value={filter}
              onChange={(e) => {
                const value = e.target.value;
                setState({ status: "loading" });
                setFilter(isRefundStatus(value) ? value : "");
              }}
            >
              <option value="">{t("all")}</option>
              {REFUND_STATUSES.map((s) => (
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
      {state.status === "error" && isNotBuilt(state.error) ? (
        <Card variant="cream" data-testid="refunds-not-built">
          <p className="type-body text-ctx-body">{t("notBuilt")}</p>
        </Card>
      ) : null}
      {state.status === "error" && !isNotBuilt(state.error) ? (
        <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
          {t("loadError")} {describe(state.error)}
        </ErrorNotice>
      ) : null}
      {state.status === "ready" && state.items.length === 0 ? (
        <Card variant="cream" data-testid="refunds-empty">
          <p className="type-body text-ctx-body">{empty}</p>
        </Card>
      ) : null}
      {state.status === "ready" ? (
        <ul className="flex max-w-3xl flex-col gap-4">
          {state.items.map((r) => (
            <li key={r.id}>
              <RefundCard
                refund={r}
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
          onClick={loadMore}
          loading={moreBusy}
          loadingLabel={t("loading")}
        >
          {t("loadMore")}
        </Button>
      ) : null}
    </div>
  );
}
