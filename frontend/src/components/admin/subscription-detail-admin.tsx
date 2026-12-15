"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  SuccessNotice,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useResource } from "@/components/account/use-resource";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import {
  adminSubscriptionsApi,
  type AdminSubscriptionsApi,
} from "@/lib/api/subscriptions";
import { formatMoney } from "@/lib/bookings/money";
import { formatDateTimeIst } from "@/lib/bookings/time";
import type { AdminSubscriptionDetail } from "@/lib/subscriptions/types";
import { SUB_VARIANT } from "./subscriptions-admin";

/** /admin/subscriptions/[id]: the subscription, its charges, and cancel (at cycle end or now). */
export function SubscriptionDetailAdmin({
  id,
  api = adminSubscriptionsApi,
}: {
  id: string;
  api?: Pick<AdminSubscriptionsApi, "get" | "cancel" | "revokeGrant">;
}) {
  const t = useTranslations("adminSubscriptions.detail");
  const ts = useTranslations("adminSubscriptions.status");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const load = useCallback(() => api.get(id), [api, id]);
  const { state, reload, refresh } = useResource<AdminSubscriptionDetail>(load);
  const [confirm, setConfirm] = useState<"cycle" | "now" | null>(null);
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
  const live = ["active", "authenticated", "pending", "paused"].includes(s.status);

  async function cancel(atCycleEnd: boolean) {
    setBusy(true);
    setError(null);
    try {
      await api.cancel(id, atCycleEnd);
      await refresh();
      setConfirm(null);
      setNotice(t(atCycleEnd ? "cancelledCycle" : "cancelledNow"));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/admin/subscriptions"
        className="inline-flex min-h-11 items-center type-body-sm text-ctx-muted hover:text-ctx-heading"
      >
        ← {t("back")}
      </Link>
      <SuccessNotice message={notice} />
      <Card className="flex flex-col gap-3" data-testid="sub-detail">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="min-w-0 type-h2 [overflow-wrap:anywhere] text-ctx-heading">
            {s.userName || s.userId}
          </h1>
          <Badge variant={SUB_VARIANT[s.status]}>{ts(s.status)}</Badge>
        </div>
        <dl className="grid gap-2 type-body-sm text-ctx-body">
          <Row label={t("plan")}>{s.planCode}</Row>
          <Row label={t("user")}>{s.userId}</Row>
          <Row label={t("provider")}>{s.providerSubscriptionId ?? "—"}</Row>
          <Row label={t("created")}>{formatDateTimeIst(s.createdAt, locale)}</Row>
          <Row label={t("periodEnd")}>
            {s.currentPeriodEnd ? formatDateTimeIst(s.currentPeriodEnd, locale) : "—"}
          </Row>
          <Row label={t("cancelAtCycleEnd")}>
            {s.cancelAtCycleEnd ? t("yes") : t("no")}
          </Row>
        </dl>
        {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
        {live ? (
          confirm ? (
            <div
              className="flex flex-col gap-2 rounded-lg border border-ctx-line p-3"
              role="group"
              aria-label={t("confirmTitle")}
            >
              <p className="type-body-sm">
                {t(confirm === "cycle" ? "confirmCycle" : "confirmNow")}
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button
                  variant="primary-light"
                  size="sm"
                  onClick={() => void cancel(confirm === "cycle")}
                  loading={busy}
                  loadingLabel={t("working")}
                >
                  {t("confirm")}
                </Button>
                <Button
                  variant="secondary-light"
                  size="sm"
                  onClick={() => setConfirm(null)}
                  disabled={busy}
                >
                  {t("keep")}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                variant="secondary-light"
                size="sm"
                onClick={() => setConfirm("cycle")}
                disabled={s.cancelAtCycleEnd}
              >
                {t("cancelCycle")}
              </Button>
              <Button
                variant="secondary-light"
                size="sm"
                onClick={() => setConfirm("now")}
              >
                {t("cancelNow")}
              </Button>
            </div>
          )
        ) : null}
      </Card>

      <Card className="flex flex-col gap-3" data-testid="sub-charges">
        <h2 className="type-h3 text-ctx-heading">{t("charges")}</h2>
        {s.charges.length === 0 ? (
          <p className="type-body-sm text-ctx-muted">{t("noCharges")}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-ctx-line">
            {s.charges.map((c) => (
              <li
                key={c.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2 type-body-sm"
              >
                <span>{c.paidAt ? formatDateTimeIst(c.paidAt, locale) : "—"}</span>
                <span className="tabular-nums">{formatMoney(c.amountPaise)}</span>
                <Badge
                  variant={
                    c.status === "captured"
                      ? "success"
                      : c.status === "failed"
                        ? "error"
                        : "neutral"
                  }
                >
                  {c.status}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {s.grants && s.grants.length > 0 ? (
        <Card className="flex flex-col gap-3" data-testid="sub-grants">
          <h2 className="type-h3 text-ctx-heading">{t("grants")}</h2>
          <ul className="flex flex-col gap-2">
            {s.grants.map((g) => (
              <li
                key={g.id}
                className="flex flex-wrap items-center justify-between gap-2 type-body-sm"
              >
                <span className="[overflow-wrap:anywhere]">
                  {formatDateTimeIst(g.until, locale)} · {g.reason}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void api.revokeGrant(g.id).then(refresh).catch(setError)}
                >
                  {t("revokeGrant")}
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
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
