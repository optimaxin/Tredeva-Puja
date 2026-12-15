"use client";

import { RefreshCwIcon } from "lucide-react";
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
import {
  adminSubscriptionsApi,
  type AdminSubscriptionsApi,
} from "@/lib/api/subscriptions";
import { formatDateTimeIst } from "@/lib/bookings/time";
import { istLocalToIso } from "@/lib/temples/admin-form";
import { formatMoney } from "@/lib/bookings/money";
import type {
  AdminPlanRow,
  AdminSubscriptionRow,
  PremiumGrant,
  SubscriptionStatus,
} from "@/lib/subscriptions/types";

export const SUB_STATUSES: SubscriptionStatus[] = [
  "created",
  "authenticated",
  "active",
  "pending",
  "halted",
  "cancelled",
  "completed",
  "paused",
];

export const SUB_VARIANT: Record<
  SubscriptionStatus,
  "success" | "warning" | "error" | "neutral"
> = {
  created: "neutral",
  authenticated: "warning",
  active: "success",
  pending: "warning",
  halted: "error",
  cancelled: "neutral",
  completed: "neutral",
  paused: "warning",
};

type Api = Pick<
  AdminSubscriptionsApi,
  "list" | "syncPlans" | "plans" | "grant" | "revokeGrant" | "grants"
>;

/** /admin/subscriptions: the list, the Razorpay plan sync, and complimentary premium grants. */
export function SubscriptionsAdmin({ api = adminSubscriptionsApi }: { api?: Api }) {
  const t = useTranslations("adminSubscriptions");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const [status, setStatus] = useState<SubscriptionStatus | "">("");
  const [more, setMore] = useState(false);
  const key = status;
  const { state: first, reload: load } = useKeyedResource(key, () =>
    api.list({ status: status || undefined }),
  );
  const [extra, setExtra] = useState<{
    key: string;
    items: AdminSubscriptionRow[];
    nextCursor: string | null;
  } | null>(null);
  const added = extra && extra.key === key ? extra : null;
  const state:
    | { status: "loading" }
    | { status: "ready"; items: AdminSubscriptionRow[]; nextCursor: string | null }
    | { status: "error"; error: unknown } =
    first.status === "ready"
      ? {
          status: "ready",
          items: [...first.data.items, ...(added?.items ?? [])],
          nextCursor: added ? added.nextCursor : first.data.nextCursor,
        }
      : first;

  async function loadMore() {
    if (state.status !== "ready" || !state.nextCursor) return;
    setMore(true);
    try {
      const p = await api.list({ status: status || undefined, cursor: state.nextCursor });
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
      <PlanSync api={api} />
      <GrantForm api={api} />

      <Field label={t("filterStatus")} className="max-w-xs">
        {(p) => (
          <Select
            {...p}
            value={status}
            onChange={(e) => setStatus(e.target.value as SubscriptionStatus | "")}
          >
            <option value="">{t("all")}</option>
            {SUB_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`status.${s}`)}
              </option>
            ))}
          </Select>
        )}
      </Field>

      {state.status === "loading" ? <ListSkeleton rows={3} label={t("loading")} /> : null}
      {state.status === "error" ? (
        <ErrorNotice onRetry={load} retryLabel={t("retry")}>
          {t("loadError")} {describe(state.error)}
        </ErrorNotice>
      ) : null}
      {state.status === "ready" && state.items.length === 0 ? (
        <p className="type-body text-ctx-body">{t("empty")}</p>
      ) : null}
      {state.status === "ready" ? (
        <ul className="flex flex-col gap-3">
          {state.items.map((s) => (
            <li key={s.id}>
              <Card className="flex flex-col gap-2" data-testid={`sub-${s.id}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="min-w-0 type-h3 [overflow-wrap:anywhere] text-ctx-heading">
                    <Link
                      href={`/admin/subscriptions/${s.id}`}
                      className="underline-offset-4 hover:underline"
                    >
                      {s.userName || s.userId}
                    </Link>
                  </h2>
                  <Badge variant={SUB_VARIANT[s.status]}>{t(`status.${s.status}`)}</Badge>
                </div>
                <p className="type-body-sm text-ctx-muted">
                  {s.planCode}
                  {s.currentPeriodEnd
                    ? ` · ${t("periodEnd", { date: formatDateTimeIst(s.currentPeriodEnd, locale) })}`
                    : ""}
                </p>
              </Card>
            </li>
          ))}
        </ul>
      ) : null}
      {state.status === "ready" && state.nextCursor ? (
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

function PlanSync({ api }: { api: Pick<AdminSubscriptionsApi, "syncPlans" | "plans"> }) {
  const t = useTranslations("adminSubscriptions.plans");
  const describe = useIdentityErrorMessage();
  const loadPlans = useCallback(() => api.plans(), [api]);
  const { state: rows, refresh } = useResource<AdminPlanRow[]>(loadPlans);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  async function run() {
    setBusy(true);
    setError(null);
    try {
      await api.syncPlans();
      await refresh();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="flex flex-col gap-3" data-testid="plan-sync">
      <h2 className="type-h3 text-ctx-heading">{t("title")}</h2>
      <p className="type-body-sm text-ctx-body">{t("body")}</p>
      {rows.status === "ready" ? (
        <ul
          className="flex flex-col gap-1 type-body-sm text-ctx-body"
          data-testid="plan-rows"
        >
          {rows.data.map((p) => (
            <li key={p.code} className="flex flex-wrap justify-between gap-2">
              <span>
                {p.code} · {formatMoney(p.amountPaise)}
              </span>
              <Badge variant={p.razorpayPlanId ? "success" : "warning"}>
                {p.razorpayPlanId ? t("synced") : t("notSynced")}
              </Badge>
            </li>
          ))}
        </ul>
      ) : null}
      {rows.status === "error" ? <ErrorNotice>{describe(rows.error)}</ErrorNotice> : null}
      <Button
        variant="secondary-light"
        size="sm"
        className="self-start"
        onClick={() => void run()}
        loading={busy}
        loadingLabel={t("syncing")}
      >
        <RefreshCwIcon aria-hidden="true" className="size-5" />
        {t("sync")}
      </Button>
      {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
    </Card>
  );
}

function GrantForm({
  api,
}: {
  api: Pick<AdminSubscriptionsApi, "grant" | "revokeGrant" | "grants">;
}) {
  const t = useTranslations("adminSubscriptions.grants");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const loadGrants = useCallback(() => api.grants(), [api]);
  const { state: grants, refresh } = useResource<PremiumGrant[]>(loadGrants);
  const [userId, setUserId] = useState("");
  const [until, setUntil] = useState("");
  const [reason, setReason] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // "Now" is read once per mount; the server re-checks the date.
  const [mountedAt] = useState(() => Date.now());

  const untilIso = istLocalToIso(until);
  const untilOk = !!untilIso && Date.parse(untilIso) > mountedAt;
  const valid = userId.trim() !== "" && untilOk && reason.trim().length >= 3;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setShown(true);
    if (!valid || !untilIso) return;
    setBusy(true);
    setError(null);
    try {
      await api.grant({ userId: userId.trim(), until: untilIso, reason: reason.trim() });
      await refresh().catch(() => undefined);
      setNotice(t("granted"));
      setUserId("");
      setReason("");
      setShown(false);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    try {
      await api.revokeGrant(id);
      await refresh().catch(() => undefined);
      setNotice(t("revoked"));
    } catch (err) {
      setError(err);
    }
  }

  return (
    <Card className="flex flex-col gap-3" data-testid="grant-form">
      <h2 className="type-h3 text-ctx-heading">{t("title")}</h2>
      <p className="type-body-sm text-ctx-body">{t("body")}</p>
      <form onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
        <Field
          label={t("userId")}
          error={shown && !userId.trim() ? t("problem.user") : undefined}
          required
        >
          {(p) => (
            <Input {...p} value={userId} onChange={(e) => setUserId(e.target.value)} />
          )}
        </Field>
        <Field
          label={t("until")}
          error={shown && !untilOk ? t("problem.until") : undefined}
          required
        >
          {(p) => (
            <Input
              {...p}
              type="datetime-local"
              value={until}
              onChange={(e) => setUntil(e.target.value)}
            />
          )}
        </Field>
        <Field
          label={t("reason")}
          error={shown && reason.trim().length < 3 ? t("problem.reason") : undefined}
          required
          className="sm:col-span-2"
        >
          {(p) => (
            <Textarea
              {...p}
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
        </Field>
        <div className="sm:col-span-2">
          <Button
            type="submit"
            variant="primary-light"
            size="sm"
            loading={busy}
            loadingLabel={t("granting")}
          >
            {t("grant")}
          </Button>
        </div>
      </form>
      {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
      <SuccessNotice message={notice} />
      {grants.status === "ready" && grants.data.length > 0 ? (
        <ul className="flex flex-col gap-2" data-testid="granted-list">
          {grants.data.map((g) => (
            <li
              key={g.id}
              className="flex flex-wrap items-center justify-between gap-2 type-body-sm text-ctx-body"
            >
              <span className="[overflow-wrap:anywhere]">
                {g.userId} · {formatDateTimeIst(g.until, locale)} · {g.reason}
              </span>
              <Button variant="ghost" size="sm" onClick={() => void revoke(g.id)}>
                {t("revoke")}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}
