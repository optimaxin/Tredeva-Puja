"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  SuccessNotice,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { StatusBadge } from "@/components/bookings/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/field";
import {
  adminDispatchApi as defaultApi,
  type AdminDispatchApi,
  type DispatchDetail,
  type OfferTimelineRow,
  type QueueItem,
  type QueueState,
  type RunDetail,
} from "@/lib/api/admin-dispatch";
import { shortId } from "@/lib/bookings/admin-view";
import { formatDateTimeIst } from "@/lib/bookings/time";
import { DOOR_OTP_STATUSES } from "@/components/bookings/live/door-otp-card";

type Api = Pick<AdminDispatchApi, "dispatch">;

const QUEUE_TONE = { manual: "error", offering: "gold", waiting: "neutral" } as const;
const OFFER_TONE = {
  offered: "gold",
  accepted: "success",
  rejected: "neutral",
  expired: "warning",
  cancelled: "neutral",
  failed: "error",
} as const;

function QueueBadge({ state }: { state: QueueState }) {
  const t = useTranslations("admin.dispatch.queueState");
  return <Badge variant={QUEUE_TONE[state]}>{t(state)}</Badge>;
}

function OfferRow({ offer }: { offer: OfferTimelineRow }) {
  const t = useTranslations("admin.dispatch");
  const locale = useLocale();
  const reason =
    offer.rejectReason &&
    t.has(`rejectReasons.${offer.rejectReason}` as "rejectReasons.busy")
      ? t(`rejectReasons.${offer.rejectReason}` as "rejectReasons.busy")
      : offer.rejectReason;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 type-body-sm text-ctx-body">
      <span className="type-label text-ctx-heading">#{offer.rank}</span>
      <span>{offer.panditName ?? shortId(offer.panditId)}</span>
      <Badge variant={OFFER_TONE[offer.status]}>{t(`offerStatus.${offer.status}`)}</Badge>
      <span className="text-ctx-muted">
        {t("offeredAt", { time: formatDateTimeIst(offer.offeredAt, locale) })}
        {offer.respondedAt
          ? ` · ${t("respondedAt", { time: formatDateTimeIst(offer.respondedAt, locale) })}`
          : ""}
      </span>
      {reason ? <span className="text-ctx-muted">· {reason}</span> : null}
    </li>
  );
}

function RunCard({ run }: { run: RunDetail }) {
  const t = useTranslations("admin.dispatch");
  const locale = useLocale();
  return (
    <Card variant="cream" className="flex flex-col gap-3" data-testid={`run-${run.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge
          variant={
            run.status === "active"
              ? "gold"
              : run.status === "assigned"
                ? "success"
                : "neutral"
          }
        >
          {t(`runStatus.${run.status}`)}
        </Badge>
        <span className="type-body-sm text-ctx-body">
          {t("runSource", { source: t(`runSources.${run.source}`) })} ·{" "}
          {formatDateTimeIst(run.startedAt, locale)}
          {run.finishedAt ? ` → ${formatDateTimeIst(run.finishedAt, locale)}` : ""}
        </span>
        {run.finishReason ? (
          <span className="type-body-sm text-ctx-muted">· {run.finishReason}</span>
        ) : null}
      </div>
      {run.offers.length === 0 ? (
        <p className="type-body-sm text-ctx-muted">{t("noOffers")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {run.offers.map((o) => (
            <OfferRow key={o.id} offer={o} />
          ))}
        </ul>
      )}
    </Card>
  );
}

function OtpResetPanel({
  bookingId,
  api,
  onDone,
}: {
  bookingId: string;
  api: Api;
  onDone: (message: string) => void;
}) {
  const t = useTranslations("admin.dispatch.otp");
  const describe = useIdentityErrorMessage();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function reset() {
    setBusy(true);
    setError(null);
    try {
      await api.dispatch.resetOtp(bookingId, reason);
      setOpen(false);
      setReason("");
      onDone(t("done"));
    } catch (e) {
      setError(describe(e));
    } finally {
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
    <Card variant="cream" className="flex flex-col gap-4" data-testid="otp-reset">
      <h3 className="type-h3 text-ctx-heading">{t("title")}</h3>
      <p className="type-body-sm text-ctx-body">{t("note")}</p>
      <Field label={t("reason")} hint={t("reasonHint")}>
        {(p) => (
          <Input
            {...p}
            maxLength={200}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        )}
      </Field>
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      <div className="flex flex-col gap-3 sm:flex-row">
        <Button
          variant="primary-light"
          onClick={reset}
          loading={busy}
          loadingLabel={t("working")}
        >
          {t("confirm")}
        </Button>
        <Button variant="secondary-light" onClick={() => setOpen(false)} disabled={busy}>
          {t("cancel")}
        </Button>
      </div>
    </Card>
  );
}

function DetailPanel({
  bookingId,
  api,
  onBack,
  onChanged,
}: {
  bookingId: string;
  api: Api;
  onBack: () => void;
  onChanged: () => void;
}) {
  const t = useTranslations("admin.dispatch");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const [detail, setDetail] = useState<DispatchDetail | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    api.dispatch.get(bookingId).then(
      (d) => !cancelled && (setDetail(d), setError(null)),
      (e: unknown) => !cancelled && setError(e),
    );
    return () => {
      cancelled = true;
    };
  }, [api, bookingId, version]);

  async function start() {
    setStarting(true);
    setActionError(null);
    setMessage(null);
    try {
      setDetail(await api.dispatch.start(bookingId));
      setMessage(t("started"));
      onChanged();
    } catch (e) {
      setActionError(describe(e));
    } finally {
      setStarting(false);
    }
  }

  const back = (
    <Button variant="secondary-light" size="sm" className="self-start" onClick={onBack}>
      ← {t("back")}
    </Button>
  );
  if (error && !detail)
    return (
      <div className="flex flex-col gap-4">
        {back}
        <ErrorNotice onRetry={() => setVersion((n) => n + 1)} retryLabel={t("retry")}>
          {t("loadError")} {describe(error)}
        </ErrorNotice>
      </div>
    );
  if (!detail)
    return (
      <div className="flex flex-col gap-4">
        {back}
        <ListSkeleton rows={2} label={t("loading")} />
      </div>
    );

  const b = detail.booking;
  // An active run already is dispatch: the server refuses a second one (already_active).
  const canStart =
    b.status === "confirmed" && b.panditId === null && detail.activeRun === null;
  const otpLive = DOOR_OTP_STATUSES.includes(b.status);
  return (
    <div className="flex flex-col gap-6">
      {back}
      <Card className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="type-h2 [overflow-wrap:anywhere] text-ctx-heading">
              {b.code}
            </h2>
            <p className="type-body-sm text-ctx-muted">
              {formatDateTimeIst(b.scheduledFor, locale)} · {b.city}
              {b.pincode ? ` ${b.pincode}` : ""} · {t(`modes.${b.mode}`)} · {b.language}
            </p>
            <p className="type-body-sm text-ctx-muted">
              {b.panditId
                ? t("assignedTo", { id: shortId(b.panditId) })
                : t("unassigned")}
            </p>
          </div>
          <StatusBadge status={b.status} />
        </div>
        <SuccessNotice message={message} />
        {actionError ? <ErrorNotice>{actionError}</ErrorNotice> : null}
        <div className="flex flex-col gap-3 sm:flex-row">
          {canStart ? (
            <Button
              variant="primary-light"
              onClick={() => void start()}
              loading={starting}
              loadingLabel={t("starting")}
            >
              {t("start")}
            </Button>
          ) : null}
        </div>
        {otpLive ? (
          <OtpResetPanel
            bookingId={bookingId}
            api={api}
            onDone={(m) => {
              setMessage(m);
              setActionError(null);
            }}
          />
        ) : null}
      </Card>

      <section aria-labelledby="runs-title" className="flex flex-col gap-3">
        <h3 id="runs-title" className="type-h3 text-ctx-heading">
          {t("runsTitle")}
        </h3>
        {detail.runs.length === 0 ? (
          <p className="type-body-sm text-ctx-muted">{t("noRuns")}</p>
        ) : (
          detail.runs.map((r) => <RunCard key={r.id} run={r} />)
        )}
      </section>

      <section aria-labelledby="cand-title" className="flex flex-col gap-3">
        <h3 id="cand-title" className="type-h3 text-ctx-heading">
          {t("candidatesTitle")}
        </h3>
        {detail.candidates.length === 0 ? (
          <p className="type-body-sm text-ctx-muted" data-testid="no-candidates">
            {t("noCandidates")}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table
              className="w-full min-w-[32rem] text-start type-body-sm"
              data-testid="candidates"
            >
              <caption className="sr-only">{t("candidatesTitle")}</caption>
              <thead>
                <tr className="border-b border-ctx-line text-ctx-muted">
                  <th scope="col" className="py-2 pe-3 text-start">
                    #
                  </th>
                  <th scope="col" className="py-2 pe-3 text-start">
                    {t("cols.pandit")}
                  </th>
                  <th scope="col" className="py-2 pe-3 text-start">
                    {t("cols.score")}
                  </th>
                  <th scope="col" className="py-2 pe-3 text-start">
                    {t("cols.distance")}
                  </th>
                  <th scope="col" className="py-2 pe-3 text-start">
                    {t("cols.jobs")}
                  </th>
                  <th scope="col" className="py-2 text-start">
                    {t("cols.rating")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {detail.candidates.map((c, i) => (
                  <tr
                    key={c.panditId}
                    className="border-b border-ctx-line/60 text-ctx-body"
                  >
                    <td className="py-2 pe-3">{i + 1}</td>
                    <td className="py-2 pe-3 text-ctx-heading">
                      {c.panditName ?? shortId(c.panditId)}
                    </td>
                    <td className="py-2 pe-3">{c.score.toFixed(2)}</td>
                    <td className="py-2 pe-3">
                      {c.distanceKm === null
                        ? "-"
                        : t("km", { km: c.distanceKm.toFixed(1) })}
                    </td>
                    <td className="py-2 pe-3">{c.jobsLast7d}</td>
                    <td className="py-2">{c.rating.toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

type QueueData =
  | { status: "loading" }
  | { status: "ready"; items: QueueItem[]; nextCursor: string | null }
  | { status: "error"; error: unknown };

/** /admin/dispatch: the bookings that need a pandit, and a booking's dispatch detail (`dispatch.manage`). */
export function DispatchAdmin({ api = defaultApi }: { api?: Api }) {
  const t = useTranslations("admin.dispatch");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const [state, setState] = useState<QueueData>({ status: "loading" });
  const [selected, setSelected] = useState<string | null>(null);
  const [moreBusy, setMoreBusy] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    api.dispatch.queue().then(
      (page) =>
        !cancelled &&
        setState({ status: "ready", items: page.items, nextCursor: page.nextCursor }),
      (error: unknown) => !cancelled && setState({ status: "error", error }),
    );
    return () => {
      cancelled = true;
    };
  }, [api, version]);

  const loadMore = useCallback(async () => {
    if (state.status !== "ready" || !state.nextCursor) return;
    setMoreBusy(true);
    try {
      const page = await api.dispatch.queue({ cursor: state.nextCursor });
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
  }, [api, state]);

  if (selected)
    return (
      <DetailPanel
        bookingId={selected}
        api={api}
        onBack={() => setSelected(null)}
        onChanged={() => setVersion((n) => n + 1)}
      />
    );

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="type-h1 text-ctx-heading">{t("title")}</h1>
        <p className="mt-3 max-w-2xl type-lead text-ctx-body">{t("lead")}</p>
      </header>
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
        <p className="type-body text-ctx-muted" data-testid="dispatch-empty">
          {t("empty")}
        </p>
      ) : null}
      {state.status === "ready" && state.items.length > 0 ? (
        <>
          <ul className="flex flex-col gap-3">
            {state.items.map((item) => (
              <li key={item.booking.id}>
                <Card
                  className="flex flex-wrap items-center justify-between gap-3"
                  data-testid={`queue-${item.booking.code}`}
                >
                  <div className="min-w-0">
                    <p className="type-label [overflow-wrap:anywhere] text-ctx-heading">
                      {item.booking.code} · {item.booking.city}
                    </p>
                    <p className="type-body-sm text-ctx-muted">
                      {formatDateTimeIst(item.booking.scheduledFor, locale)} ·{" "}
                      {t(`modes.${item.booking.mode}`)}
                      {item.run
                        ? ` · ${t("offerCount", { count: item.run.offerCount })}`
                        : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <QueueBadge state={item.state} />
                    <Button
                      size="sm"
                      variant="secondary-light"
                      onClick={() => setSelected(item.booking.id)}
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
              onClick={() => void loadMore()}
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
