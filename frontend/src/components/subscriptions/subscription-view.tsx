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
import { subscriptionsApi, type SubscriptionsApi } from "@/lib/api/subscriptions";
import { formatMoney } from "@/lib/bookings/money";
import { IST } from "@/lib/bookings/time";
import type { SubscriptionStatus } from "@/lib/subscriptions/types";

const fmtDate = (iso: string, locale: string) =>
  new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", {
    timeZone: IST,
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(iso));

const BADGE: Record<SubscriptionStatus, "success" | "warning" | "error" | "neutral"> = {
  created: "neutral",
  authenticated: "warning",
  active: "success",
  pending: "warning",
  halted: "error",
  cancelled: "neutral",
  completed: "neutral",
  paused: "warning",
};

/** /account/subscription: status, period end, cancel at cycle end, and the charges list. */
export function SubscriptionView({
  api = subscriptionsApi,
}: {
  api?: Pick<SubscriptionsApi, "me" | "cancel" | "charges">;
}) {
  const t = useTranslations("subscription");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const load = useCallback(
    () => Promise.all([api.me(), api.charges().catch(() => ({ items: [] }))]),
    [api],
  );
  const { state, reload, refresh } = useResource(load);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  if (state.status === "loading") return <ListSkeleton rows={2} label={t("loading")} />;
  if (state.status === "error")
    return (
      <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
        {t("loadError")} {describe(state.error)}
      </ErrorNotice>
    );
  const [me, charges] = state.data;
  const sub = me.subscription;
  const endDate = sub?.currentPeriodEnd ?? me.currentPeriodEnd ?? null;
  const cancellable =
    !!sub &&
    !sub.cancelAtCycleEnd &&
    ["active", "authenticated", "pending"].includes(sub.status);

  async function cancel() {
    if (!sub || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.cancel(sub.id, true);
      await refresh();
      setConfirming(false);
      setNotice(t("cancel.done"));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  if (!sub && me.source !== "grant") {
    return (
      <Card className="flex flex-col items-start gap-4" data-testid="subscription-none">
        <h2 className="type-h3 text-ctx-heading">{t("none.title")}</h2>
        <p className="type-body text-ctx-body">{t("none.body")}</p>
        <Button asChild variant="primary-light" size="sm">
          <Link href="/premium">{t("none.cta")}</Link>
        </Button>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <SuccessNotice message={notice} />
      <Card className="flex flex-col gap-4" data-testid="subscription-card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2 className="type-h3 text-ctx-heading">{t("title")}</h2>
          {sub ? (
            <Badge variant={BADGE[sub.status]}>{t(`status.${sub.status}`)}</Badge>
          ) : (
            <Badge variant="success">{t("grant.badge")}</Badge>
          )}
        </div>
        {me.source === "grant" && !sub ? (
          <p className="type-body text-ctx-body">
            {endDate
              ? t("grant.until", { date: fmtDate(endDate, locale) })
              : t("grant.body")}
          </p>
        ) : null}
        {sub ? (
          <dl className="flex flex-col gap-2 type-body">
            <div className="flex flex-wrap justify-between gap-2">
              <dt className="text-ctx-muted">{t("plan")}</dt>
              <dd>
                {t.has(`plans.${sub.planCode}` as "plans.premium_monthly")
                  ? t(`plans.${sub.planCode}` as "plans.premium_monthly")
                  : sub.planCode}
              </dd>
            </div>
            {endDate ? (
              <div className="flex flex-wrap justify-between gap-2">
                <dt className="text-ctx-muted">
                  {sub.cancelAtCycleEnd ||
                  sub.status === "cancelled" ||
                  sub.status === "halted"
                    ? t("endsOn")
                    : t("renewsOn")}
                </dt>
                <dd data-testid="period-end">{fmtDate(endDate, locale)}</dd>
              </div>
            ) : null}
          </dl>
        ) : null}
        {sub?.cancelAtCycleEnd ? (
          <p className="rounded-lg border border-warning/40 bg-warning/10 p-3 type-body-sm text-warning-ink">
            {t("cancel.scheduled", { date: endDate ? fmtDate(endDate, locale) : "" })}
          </p>
        ) : null}
        {sub?.status === "halted" ? (
          <p className="rounded-lg border border-error/30 bg-error/10 p-3 type-body-sm text-error-ink">
            {t("haltedNote")}
          </p>
        ) : null}
        {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
        {cancellable ? (
          confirming ? (
            <div
              className="flex flex-col gap-3 rounded-lg border border-ctx-line p-4"
              role="group"
              aria-label={t("cancel.confirmTitle")}
            >
              <p className="type-body-sm text-ctx-body">
                {t("cancel.confirmBody", {
                  date: endDate ? fmtDate(endDate, locale) : "",
                })}
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button
                  variant="primary-light"
                  size="sm"
                  onClick={() => void cancel()}
                  loading={busy}
                  loadingLabel={t("cancel.working")}
                >
                  {t("cancel.confirm")}
                </Button>
                <Button
                  variant="secondary-light"
                  size="sm"
                  onClick={() => setConfirming(false)}
                  disabled={busy}
                >
                  {t("cancel.keep")}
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
              {t("cancel.cta")}
            </Button>
          )
        ) : null}
      </Card>

      <Card className="flex flex-col gap-3" data-testid="charges">
        <h2 className="type-h3 text-ctx-heading">{t("charges.title")}</h2>
        {charges.items.length === 0 ? (
          <p className="type-body-sm text-ctx-muted">{t("charges.empty")}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-ctx-line">
            {charges.items.map((c) => (
              <li
                key={c.id}
                className="flex flex-wrap items-center justify-between gap-2 py-3 type-body-sm"
              >
                <span className="text-ctx-body">
                  {c.paidAt ? fmtDate(c.paidAt, locale) : t("charges.pending")}
                </span>
                <span className="text-ctx-heading tabular-nums">
                  {formatMoney(c.amountPaise)}
                </span>
                <Badge
                  variant={
                    c.status === "captured"
                      ? "success"
                      : c.status === "failed"
                        ? "error"
                        : "neutral"
                  }
                >
                  {t.has(`charges.status.${c.status}` as "charges.status.captured")
                    ? t(`charges.status.${c.status}` as "charges.status.captured")
                    : c.status}
                </Badge>
              </li>
            ))}
          </ul>
        )}
        <p className="type-body-sm text-ctx-muted">{t("charges.note")}</p>
      </Card>
    </div>
  );
}
