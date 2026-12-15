"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  SuccessNotice,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useKeyedResource } from "@/components/account/use-keyed-resource";
import { useResource } from "@/components/account/use-resource";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { Link } from "@/i18n/navigation";
import { adminLiveApi, type AdminLiveApi } from "@/lib/api/live";
import { formatDateTimeIst } from "@/lib/bookings/time";
import type { AdminLiveDetail, AdminLiveRow, LiveState } from "@/lib/live/types";

const STATES: LiveState[] = ["scheduled", "open", "live", "ended", "failed"];
const VARIANT: Record<LiveState, "success" | "warning" | "error" | "neutral"> = {
  scheduled: "neutral",
  open: "warning",
  live: "success",
  ended: "neutral",
  failed: "error",
};

/** /admin/live-sessions: online bookings' rooms, filter by state and date (`bookings.manage`). */
export function LiveSessionsAdmin({
  api = adminLiveApi,
}: {
  api?: Pick<AdminLiveApi, "list">;
}) {
  const t = useTranslations("adminLive");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const [state, setState] = useState<LiveState | "">("");
  const [date, setDate] = useState("");
  const [more, setMore] = useState(false);
  const key = `${state}|${date}`;
  const params = { state: state || undefined, date: date || undefined };
  const { state: first, reload: load } = useKeyedResource(key, () => api.list(params));
  const [extra, setExtra] = useState<{
    key: string;
    items: AdminLiveRow[];
    nextCursor: string | null;
  } | null>(null);
  const added = extra && extra.key === key ? extra : null;
  const data:
    | { status: "loading" }
    | { status: "ready"; items: AdminLiveRow[]; nextCursor: string | null }
    | { status: "error"; error: unknown } =
    first.status === "ready"
      ? {
          status: "ready",
          items: [...first.data.items, ...(added?.items ?? [])],
          nextCursor: added ? added.nextCursor : first.data.nextCursor,
        }
      : first;

  async function loadMore() {
    if (data.status !== "ready" || !data.nextCursor) return;
    setMore(true);
    try {
      const p = await api.list({ ...params, cursor: data.nextCursor });
      setExtra({
        key,
        items: [...(added?.items ?? []), ...p.items],
        nextCursor: p.nextCursor,
      });
    } catch {
      // The next "Show more" press retries.
    } finally {
      setMore(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <h1 className="type-h2 text-ctx-heading">{t("title")}</h1>
      <p className="max-w-2xl type-body text-ctx-body">{t("lead")}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("filterState")}>
          {(p) => (
            <Select
              {...p}
              value={state}
              onChange={(e) => setState(e.target.value as LiveState | "")}
            >
              <option value="">{t("all")}</option>
              {STATES.map((s) => (
                <option key={s} value={s}>
                  {t(`state.${s}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t("date")} hint={t("dateHint")}>
          {(p) => (
            <Input
              {...p}
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          )}
        </Field>
      </div>
      {data.status === "loading" ? <ListSkeleton rows={3} label={t("loading")} /> : null}
      {data.status === "error" ? (
        <ErrorNotice onRetry={load} retryLabel={t("retry")}>
          {t("loadError")} {describe(data.error)}
        </ErrorNotice>
      ) : null}
      {data.status === "ready" && data.items.length === 0 ? (
        <p className="type-body text-ctx-body">{t("empty")}</p>
      ) : null}
      {data.status === "ready" ? (
        <ul className="flex flex-col gap-3">
          {data.items.map((r) => (
            <li key={r.bookingId}>
              <Card className="flex flex-col gap-2" data-testid={`live-${r.bookingId}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="min-w-0 type-h3 [overflow-wrap:anywhere] text-ctx-heading">
                    <Link
                      href={`/admin/live-sessions/${r.bookingId}`}
                      className="underline-offset-4 hover:underline"
                    >
                      {r.bookingCode}
                    </Link>
                  </h2>
                  <Badge variant={VARIANT[r.state]}>{t(`state.${r.state}`)}</Badge>
                </div>
                <p className="type-body-sm text-ctx-muted">
                  {formatDateTimeIst(r.scheduledFor, locale)}
                  {` · ${t("recording")}: ${t(`recordingState.${r.recording.state}`)}`}
                </p>
              </Card>
            </li>
          ))}
        </ul>
      ) : null}
      {data.status === "ready" && data.nextCursor ? (
        <Button
          variant="secondary-light"
          className="self-center"
          onClick={() => void loadMore()}
          loading={more}
          loadingLabel={t("loading")}
        >
          {t("loadMore")}
        </Button>
      ) : null}
    </div>
  );
}

/** /admin/live-sessions/[bookingId]: events, network checks, recording state and delete. */
export function LiveSessionDetailAdmin({
  bookingId,
  api = adminLiveApi,
}: {
  bookingId: string;
  api?: Pick<AdminLiveApi, "get" | "deleteRecording">;
}) {
  const t = useTranslations("adminLive.detail");
  const tl = useTranslations("adminLive");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const load = useCallback(() => api.get(bookingId), [api, bookingId]);
  const { state, reload, refresh } = useResource<AdminLiveDetail>(load);
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (state.status === "loading") return <ListSkeleton rows={2} label={t("loading")} />;
  if (state.status === "error")
    return (
      <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
        {t("loadError")} {describe(state.error)}
      </ErrorNotice>
    );
  const s = state.data;
  const canDelete = ["ready", "failed", "processing"].includes(s.recording.state);

  async function remove() {
    if (reason.trim().length < 3) return setError(new Error("reason"));
    setBusy(true);
    setError(null);
    try {
      await api.deleteRecording(bookingId, reason.trim());
      await refresh();
      setConfirming(false);
      setReason("");
      setNotice(t("deleted"));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  const when = (iso: string | null) => (iso ? formatDateTimeIst(iso, locale) : "—");
  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/admin/live-sessions"
        className="inline-flex min-h-11 items-center type-body-sm text-ctx-muted hover:text-ctx-heading"
      >
        ← {t("back")}
      </Link>
      <SuccessNotice message={notice} />
      <Card className="flex flex-col gap-3" data-testid="live-detail">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="type-h2 [overflow-wrap:anywhere] text-ctx-heading">
            {s.bookingCode}
          </h1>
          <Badge variant={VARIANT[s.state]}>{tl(`state.${s.state}`)}</Badge>
        </div>
        <dl className="grid gap-2 type-body-sm text-ctx-body">
          <Row label={t("room")}>{s.room}</Row>
          <Row label={t("scheduledFor")}>{when(s.scheduledFor)}</Row>
          <Row label={t("openedAt")}>{when(s.openedAt)}</Row>
          <Row label={t("startedAt")}>{when(s.startedAt)}</Row>
          <Row label={t("endedAt")}>{when(s.endedAt)}</Row>
          <Row label={t("customerConsent")}>
            {s.recording.customerConsent ? t("yes") : t("no")}
          </Row>
          <Row label={t("panditConsent")}>
            {s.recording.panditConsent ? t("yes") : t("no")}
          </Row>
          <Row label={t("recording")}>{tl(`recordingState.${s.recording.state}`)}</Row>
          {s.recording.expiresAt ? (
            <Row label={t("recordingExpires")}>{when(s.recording.expiresAt)}</Row>
          ) : null}
          <Row label={t("customerJoined")}>{when(s.customerJoinedAt)}</Row>
          <Row label={t("panditJoined")}>{when(s.panditJoinedAt)}</Row>
          <Row label={t("bookingStatus")}>{s.bookingStatus}</Row>
        </dl>
        {canDelete ? (
          confirming ? (
            <div
              className="flex flex-col gap-3 rounded-lg border border-ctx-line p-3"
              role="group"
              aria-label={t("deleteTitle")}
            >
              <Field label={t("reason")} hint={t("reasonHint")} required>
                {(p) => (
                  <Textarea
                    {...p}
                    rows={2}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                )}
              </Field>
              {error ? (
                <ErrorNotice>
                  {error instanceof Error && error.message === "reason"
                    ? t("reasonRequired")
                    : describe(error)}
                </ErrorNotice>
              ) : null}
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button
                  variant="primary-light"
                  size="sm"
                  onClick={() => void remove()}
                  loading={busy}
                  loadingLabel={t("deleting")}
                >
                  {t("deleteConfirm")}
                </Button>
                <Button
                  variant="secondary-light"
                  size="sm"
                  onClick={() => setConfirming(false)}
                  disabled={busy}
                >
                  {t("keep")}
                </Button>
              </div>
            </div>
          ) : (
            <Button
              variant="secondary-light"
              size="sm"
              className="self-start"
              onClick={() => setConfirming(true)}
            >
              {t("delete")}
            </Button>
          )
        ) : null}
      </Card>

      <Card className="flex flex-col gap-3" data-testid="live-checks">
        <h2 className="type-h3 text-ctx-heading">{t("checks")}</h2>
        {s.networkChecks.length === 0 ? (
          <p className="type-body-sm text-ctx-muted">{t("noChecks")}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-ctx-line">
            {s.networkChecks.map((c) => (
              <li
                key={c.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2 type-body-sm"
              >
                <span>{when(c.createdAt)}</span>
                <span className="tabular-nums">
                  {c.downKbps}/{c.upKbps} kbps · {c.rttMs} ms
                </span>
                <Badge
                  variant={
                    c.verdict === "good"
                      ? "success"
                      : c.verdict === "poor"
                        ? "error"
                        : "warning"
                  }
                >
                  {t(`verdict.${c.verdict}`)}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="flex flex-col gap-3" data-testid="live-events">
        <h2 className="type-h3 text-ctx-heading">{t("events")}</h2>
        {s.events.length === 0 ? (
          <p className="type-body-sm text-ctx-muted">{t("noEvents")}</p>
        ) : (
          <ol className="flex flex-col gap-2">
            {s.events.map((e) => (
              <li
                key={e.id}
                className="flex flex-wrap justify-between gap-2 type-body-sm"
              >
                <span className="text-ctx-heading">{e.kind}</span>
                <span className="text-ctx-muted">{when(e.createdAt)}</span>
              </li>
            ))}
          </ol>
        )}
      </Card>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap justify-between gap-2">
      <dt className="text-ctx-muted">{label}</dt>
      <dd className="[overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}
