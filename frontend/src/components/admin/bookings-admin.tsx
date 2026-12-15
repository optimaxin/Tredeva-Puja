"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  SuccessNotice,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useResource } from "@/components/account/use-resource";
import { BookingTimeline } from "@/components/bookings/booking-timeline";
import { QuoteLines } from "@/components/bookings/quote-lines";
import { StatusBadge } from "@/components/bookings/status-badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import {
  adminBookingsApi as defaultApi,
  type AdminBookingDetail,
  type AdminBookingSummary,
  type AdminCancelResult,
  type AdminBookingsApi,
} from "@/lib/api/admin-bookings";
import { adminAddressText, refundableSummary, shortId } from "@/lib/bookings/admin-view";
import { createIdempotencyKeys } from "@/lib/bookings/idempotency";
import { hasPermission } from "@/lib/permissions";
import { useSession } from "@/lib/session";
import { adminPanditsApi, type AdminPanditRow } from "@/lib/api/admin-pandits";
import type { BookingStatus } from "@/lib/api/bookings";
import { formatMoney, parseRupeesToPaise } from "@/lib/bookings/money";
import {
  adminCanAssign,
  adminCanCancel,
  BOOKING_STATUSES,
  isBookingStatus,
} from "@/lib/bookings/status";
import { formatDateTimeIst } from "@/lib/bookings/time";
import { pickText } from "@/lib/catalog/format";

type Api = Pick<AdminBookingsApi, "bookings">;

function AssignPanel({
  booking,
  api,
  onChanged,
}: {
  booking: AdminBookingDetail;
  api: Api;
  onChanged: (b: AdminBookingDetail, message: string) => void;
}) {
  const t = useTranslations("admin.bookings.assign");
  const describe = useIdentityErrorMessage();
  const [panditId, setPanditId] = useState("");
  const [pandits, setPandits] = useState<AdminPanditRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    adminPanditsApi.list({ status: "approved", limit: 100 }).then(
      (page) => !cancelled && setPandits(page.items),
      // Staff without pandits.view cannot list pandits: fall back to typing an id.
      () => !cancelled && setPandits(null),
    );
    return () => {
      cancelled = true;
    };
  }, []);

  async function assign() {
    setBusy(true);
    setError(null);
    try {
      onChanged(await api.bookings.assign(booking.id, panditId.trim()), t("done"));
    } catch (e) {
      setError(describe(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card variant="cream" className="flex flex-col gap-4">
      <h3 className="type-h3 text-ctx-heading">{t("title")}</h3>
      {pandits ? (
        <Field label={t("pandit")}>
          {(p) => (
            <Select {...p} value={panditId} onChange={(e) => setPanditId(e.target.value)}>
              <option value="">{t("choose")}</option>
              {pandits.map((p2) => (
                <option key={p2.id} value={p2.id}>
                  {p2.fullName ?? p2.id}
                </option>
              ))}
            </Select>
          )}
        </Field>
      ) : (
        <Field label={t("panditId")} hint={t("panditIdHint")}>
          {(p) => (
            <Input
              {...p}
              value={panditId}
              onChange={(e) => setPanditId(e.target.value)}
            />
          )}
        </Field>
      )}
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      <Button
        variant="primary-light"
        className="self-start"
        onClick={assign}
        loading={busy}
        loadingLabel={t("assigning")}
        disabled={panditId.trim() === ""}
      >
        {t("submit")}
      </Button>
    </Card>
  );
}

function CancelPanel({
  booking,
  api,
  onChanged,
}: {
  booking: AdminBookingDetail;
  api: Api;
  onChanged: (b: AdminBookingDetail, message: string) => void;
}) {
  const t = useTranslations("admin.bookings.cancel");
  const describe = useIdentityErrorMessage();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function cancel() {
    setBusy(true);
    setError(null);
    try {
      const result: AdminCancelResult = await api.bookings.cancel(
        booking.id,
        reason.trim(),
      );
      const refund = result.refundPreview;
      onChanged(
        result.booking,
        refund.amountPaise > 0
          ? t("doneRefund", { amount: formatMoney(refund.amountPaise) })
          : t("done"),
      );
    } catch (e) {
      setError(describe(e));
      setBusy(false);
    }
  }

  if (!open)
    return (
      <Button
        variant="secondary-light"
        className="self-start"
        onClick={() => setOpen(true)}
      >
        {t("button")}
      </Button>
    );
  return (
    <Card variant="cream" className="flex flex-col gap-4">
      <h3 className="type-h3 text-ctx-heading">{t("title")}</h3>
      <p className="type-body-sm text-ctx-body">{t("note")}</p>
      <Field label={t("reason")} required>
        {(p) => (
          <Textarea {...p} value={reason} onChange={(e) => setReason(e.target.value)} />
        )}
      </Field>
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      <div className="flex flex-col gap-3 sm:flex-row">
        <Button
          variant="primary-light"
          onClick={cancel}
          loading={busy}
          loadingLabel={t("cancelling")}
          disabled={reason.trim() === ""}
        >
          {t("confirm")}
        </Button>
        <Button variant="secondary-light" onClick={() => setOpen(false)} disabled={busy}>
          {t("keep")}
        </Button>
      </div>
    </Card>
  );
}

function RefundPanel({
  booking,
  api,
  remainingPaise,
  onChanged,
}: {
  booking: AdminBookingDetail;
  api: Api;
  remainingPaise: number;
  onChanged: (b: AdminBookingDetail, message: string) => void;
}) {
  const t = useTranslations("admin.bookings.refund");
  const describe = useIdentityErrorMessage();
  const keys = useMemo(() => createIdempotencyKeys(), []);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const paise = parseRupeesToPaise(amount);
  const amountInvalid = amount.trim() !== "" && paise === null;

  async function submit() {
    if (paise === null) return;
    const input = { amountPaise: paise, reason: reason.trim() };
    // One key per attempt: kept on a retry of this body, new once the body changes or it succeeds.
    const attempt = { bookingId: booking.id, ...input };
    setBusy(true);
    setError(null);
    try {
      const refund = await api.bookings.refund(
        booking.id,
        input,
        keys.keyFor("refund", attempt),
      );
      keys.rotate("refund");
      setBusy(false);
      setOpen(false);
      setAmount("");
      setReason("");
      const values = { amount: formatMoney(refund.amountPaise), code: booking.code };
      onChanged(
        booking,
        refund.status === "pending_approval"
          ? t("doneApproval", values)
          : t("done", values),
      );
    } catch (e) {
      setError(describe(e));
      setBusy(false);
    }
  }

  if (!open)
    return (
      <Button
        variant="secondary-light"
        className="self-start"
        onClick={() => setOpen(true)}
      >
        {t("button")}
      </Button>
    );
  return (
    <Card variant="cream" className="flex flex-col gap-4" data-testid="manual-refund">
      <h3 className="type-h3 text-ctx-heading">{t("title")}</h3>
      <p className="type-body-sm text-ctx-body">{t("note")}</p>
      <p className="type-label text-ctx-heading" data-testid="refundable-remaining">
        {t("remaining", { amount: formatMoney(remainingPaise) })}
      </p>
      <Field
        label={t("amount")}
        hint={t("amountHint")}
        error={amountInvalid ? t("amountInvalid") : undefined}
        required
      >
        {(p) => (
          <Input
            {...p}
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        )}
      </Field>
      <Field label={t("reason")} required>
        {(p) => (
          <Textarea {...p} value={reason} onChange={(e) => setReason(e.target.value)} />
        )}
      </Field>
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      <div className="flex flex-col gap-3 sm:flex-row">
        <Button
          variant="primary-light"
          onClick={submit}
          loading={busy}
          loadingLabel={t("working")}
          disabled={paise === null || reason.trim() === ""}
        >
          {t("submit")}
        </Button>
        <Button variant="secondary-light" onClick={() => setOpen(false)} disabled={busy}>
          {t("cancel")}
        </Button>
      </div>
    </Card>
  );
}

function BookingPanel({
  id,
  api,
  onBack,
  onChanged,
}: {
  id: string;
  api: Api;
  onBack: () => void;
  onChanged: () => void;
}) {
  const t = useTranslations("admin.bookings");
  const tm = useTranslations("booking.flow.mode");
  const tb = useTranslations("booking");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const load = useCallback(() => api.bookings.get(id), [api, id]);
  const { state, reload, refresh } = useResource<AdminBookingDetail>(load);
  const [notice, setNotice] = useState<string | null>(null);
  const { permissions } = useSession();
  const canRefund = hasPermission(permissions, "bookings.refund");

  if (state.status === "loading") return <ListSkeleton rows={3} label={t("loading")} />;
  if (state.status === "error")
    return (
      <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
        {t("loadError")} {describe(state.error)}
      </ErrorNotice>
    );
  const b = state.data;
  const changed = (_next: AdminBookingDetail, message: string) => {
    setNotice(message);
    onChanged();
    void refresh().catch(() => undefined);
  };
  const refundStatusLabel = (status: string) => {
    const key = `refundStatus.${status}` as "refundStatus.processed";
    return tb.has(key) ? tb(key) : status;
  };
  const money = refundableSummary(b.payments, b.refunds);
  const row = (label: string, value: string | null | undefined) =>
    value ? (
      <div className="grid grid-cols-[7rem_1fr] gap-3">
        <dt className="text-ctx-muted">{label}</dt>
        <dd className="min-w-0 [overflow-wrap:anywhere] text-ctx-heading">{value}</dd>
      </div>
    ) : null;

  return (
    <div className="flex flex-col gap-5">
      <Button variant="ghost" size="sm" className="self-start" onClick={onBack}>
        ← {t("backToList")}
      </Button>
      <SuccessNotice message={notice} />
      <Card className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="type-h2 text-ctx-heading">
              {pickText(b.pujaType.nameEn, b.pujaType.nameHi, locale)}
            </h2>
            <p className="type-body-sm text-ctx-muted">{b.code}</p>
          </div>
          <StatusBadge status={b.status} />
        </div>
        <dl className="flex flex-col gap-2 type-body">
          {row(t("customer"), shortId(b.customerId))}
          {row(t("when"), formatDateTimeIst(b.scheduledFor, locale))}
          {row(
            t("how"),
            `${tm(`${b.mode}.title`)}${b.mode === "offline" ? ` · ${tm(`${b.tier}.title`)}` : ""}`,
          )}
          {row(t("where"), adminAddressText(b.address))}
          {row(t("sankalp"), b.sankalpName)}
          {row(t("gotra"), b.gotra)}
          {row(t("notes"), b.notes)}
          {row(t("pandit"), b.panditId ? shortId(b.panditId) : null)}
          {row(
            t("cancelledBy"),
            b.cancelledBy
              ? `${b.cancelledBy}${b.cancelReason ? `: ${b.cancelReason}` : ""}`
              : null,
          )}
          {row(t("total"), formatMoney(b.totalPaise))}
          {row(
            t("payment"),
            b.payment
              ? `${b.payment.status}${b.payment.method ? ` · ${b.payment.method}` : ""}`
              : null,
          )}
        </dl>
      </Card>
      {adminCanAssign(b.status) ? (
        <AssignPanel booking={b} api={api} onChanged={changed} />
      ) : null}
      {adminCanCancel(b.status) ? (
        <CancelPanel booking={b} api={api} onChanged={changed} />
      ) : null}
      {canRefund && money.remainingPaise > 0 ? (
        <RefundPanel
          booking={b}
          api={api}
          remainingPaise={money.remainingPaise}
          onChanged={changed}
        />
      ) : null}
      <Card className="flex flex-col gap-4">
        <h3 className="type-h3 text-ctx-heading">{t("timeline")}</h3>
        <BookingTimeline events={b.events} />
      </Card>
      <Card className="flex flex-col gap-4" data-testid="admin-payments">
        <h3 className="type-h3 text-ctx-heading">{t("payments")}</h3>
        {b.payments.length === 0 ? (
          <p className="type-body-sm text-ctx-muted">{t("noPayments")}</p>
        ) : (
          <ul className="flex flex-col gap-2 type-body-sm text-ctx-body">
            {b.payments.map((p) => (
              <li key={p.id} className="[overflow-wrap:anywhere]">
                {p.provider} · {p.status} · {formatMoney(p.amountPaise)} ·{" "}
                {p.providerOrderId}
                {p.providerPaymentId ? ` · ${p.providerPaymentId}` : ""}
                {p.capturedAt ? ` · ${formatDateTimeIst(p.capturedAt, locale)}` : ""}
              </li>
            ))}
          </ul>
        )}
      </Card>
      {b.refunds.length > 0 ? (
        <Card className="flex flex-col gap-4" data-testid="admin-refunds">
          <h3 className="type-h3 text-ctx-heading">{tb("detail.refunds.title")}</h3>
          <ul className="flex flex-col gap-2 type-body-sm text-ctx-body">
            {b.refunds.map((r) => (
              <li key={r.id}>
                {formatMoney(r.amountPaise)} · {refundStatusLabel(r.status)} ·{" "}
                {formatDateTimeIst(r.createdAt, locale)}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      <Card className="flex flex-col gap-4" data-testid="admin-trail">
        <h3 className="type-h3 text-ctx-heading">{t("trail")}</h3>
        <ul className="flex flex-col gap-2 type-body-sm text-ctx-body">
          {b.adminEvents.map((e, i) => (
            <li key={`${e.at}-${e.event}-${i}`} className="[overflow-wrap:anywhere]">
              {formatDateTimeIst(e.at, locale)} · {e.event} · {e.fromStatus ?? "-"} →{" "}
              {e.toStatus} · {e.actorRole}
              {e.actorUserId ? ` ${shortId(e.actorUserId)}` : ""}
              {e.reason ? ` · ${e.reason}` : ""}
            </li>
          ))}
        </ul>
      </Card>
      <Card className="flex flex-col gap-4">
        <h3 className="type-h3 text-ctx-heading">{t("price")}</h3>
        <QuoteLines quote={b.quote} />
      </Card>
    </div>
  );
}

interface Filters {
  status: BookingStatus | "";
  q: string;
  from: string;
  to: string;
}
const NO_FILTERS: Filters = { status: "", q: "", from: "", to: "" };

type ListState =
  | { status: "loading" }
  | { status: "ready"; items: AdminBookingSummary[]; nextCursor: string | null }
  | { status: "error"; error: unknown };

/** /admin/bookings: filter, open a booking, assign a pandit, cancel (`bookings.manage`). */
export function BookingsAdmin({ api = defaultApi }: { api?: Api }) {
  const t = useTranslations("admin.bookings");
  const ts = useTranslations("booking.status");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const [draft, setDraft] = useState<Filters>(NO_FILTERS);
  const [applied, setApplied] = useState<Filters>(NO_FILTERS);
  const [state, setState] = useState<ListState>({ status: "loading" });
  const [selected, setSelected] = useState<string | null>(null);
  const [moreBusy, setMoreBusy] = useState(false);
  const [version, setVersion] = useState(0);

  const params = (f: Filters, cursor?: string | null) => ({
    status: f.status || undefined,
    q: f.q || undefined,
    from: f.from || undefined,
    to: f.to || undefined,
    cursor,
  });

  useEffect(() => {
    let cancelled = false;
    api.bookings.list(params(applied)).then(
      (page) =>
        !cancelled &&
        setState({ status: "ready", items: page.items, nextCursor: page.nextCursor }),
      (error: unknown) => !cancelled && setState({ status: "error", error }),
    );
    return () => {
      cancelled = true;
    };
  }, [api, applied, version]);

  async function loadMore() {
    if (state.status !== "ready" || !state.nextCursor) return;
    setMoreBusy(true);
    try {
      const page = await api.bookings.list(params(applied, state.nextCursor));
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

  if (selected) {
    return (
      <BookingPanel
        id={selected}
        api={api}
        onBack={() => setSelected(null)}
        onChanged={() => setVersion((n) => n + 1)}
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="type-h1 text-ctx-heading">{t("title")}</h1>
        <p className="mt-3 max-w-2xl type-lead text-ctx-body">{t("lead")}</p>
      </header>

      <form
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
        aria-label={t("filters")}
        onSubmit={(e) => {
          e.preventDefault();
          setState({ status: "loading" });
          setApplied(draft);
        }}
      >
        <Field label={t("status")}>
          {(p) => (
            <Select
              {...p}
              value={draft.status}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  status: isBookingStatus(e.target.value) ? e.target.value : "",
                })
              }
            >
              <option value="">{t("all")}</option>
              {BOOKING_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {ts(s)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t("search")} hint={t("searchHint")}>
          {(p) => (
            <Input
              {...p}
              value={draft.q}
              onChange={(e) => setDraft({ ...draft, q: e.target.value })}
            />
          )}
        </Field>
        <Field label={t("from")}>
          {(p) => (
            <Input
              {...p}
              type="date"
              value={draft.from}
              onChange={(e) => setDraft({ ...draft, from: e.target.value })}
            />
          )}
        </Field>
        <Field label={t("to")}>
          {(p) => (
            <Input
              {...p}
              type="date"
              value={draft.to}
              onChange={(e) => setDraft({ ...draft, to: e.target.value })}
            />
          )}
        </Field>
        <div className="sm:col-span-2 lg:col-span-4">
          <Button type="submit" variant="primary-light">
            {t("apply")}
          </Button>
        </div>
      </form>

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
        <p className="type-body text-ctx-muted" data-testid="admin-bookings-empty">
          {t("empty")}
        </p>
      ) : null}
      {state.status === "ready" && state.items.length > 0 ? (
        <>
          <ul className="flex flex-col gap-3">
            {state.items.map((b) => (
              <li key={b.id}>
                <Card
                  className="flex flex-wrap items-center justify-between gap-3"
                  data-testid={`booking-${b.code}`}
                >
                  <div className="min-w-0">
                    <p className="type-label [overflow-wrap:anywhere] text-ctx-heading">
                      {b.code} · {pickText(b.pujaType.nameEn, b.pujaType.nameHi, locale)}
                    </p>
                    <p className="type-body-sm text-ctx-muted">
                      {formatDateTimeIst(b.scheduledFor, locale)} ·{" "}
                      {formatMoney(b.totalPaise)}
                      {` · ${shortId(b.customerId)}`}
                    </p>
                    {b.cancelledBy ? (
                      <p className="type-body-sm [overflow-wrap:anywhere] text-ctx-muted">
                        {t("cancelledBy")}: {b.cancelledBy}
                        {b.cancelReason ? `, ${b.cancelReason}` : ""}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-3">
                    <StatusBadge status={b.status} />
                    <Button
                      size="sm"
                      variant="secondary-light"
                      onClick={() => setSelected(b.id)}
                    >
                      {t("open")}
                    </Button>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
          {state.nextCursor ? (
            <Button
              variant="secondary-light"
              className="self-center"
              onClick={loadMore}
              loading={moreBusy}
              loadingLabel={t("loading")}
            >
              {t("loadMore")}
            </Button>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
