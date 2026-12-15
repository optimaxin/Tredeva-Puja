"use client";

import { AwardIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useResource } from "@/components/account/use-resource";
import { PanditShell } from "@/components/pandit/pandit-shell";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import {
  rewardsApi,
  type PanditRewards,
  type RewardsApi,
  type TierView,
} from "@/lib/api/rewards";
import { formatMoney } from "@/lib/bookings/money";
import { formatDateTimeIst } from "@/lib/bookings/time";
import { pickText } from "@/lib/catalog/format";
import { labelOr } from "@/components/phase9/labels";

function Progress({ percent, label }: { percent: number; label: string }) {
  const value = Math.min(100, Math.max(0, Math.round(percent)));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      className="h-3 w-full overflow-hidden rounded-pill bg-ctx-line"
    >
      <div className="h-full rounded-pill bg-ctx-accent" style={{ width: `${value}%` }} />
    </div>
  );
}

function TierName({ tier }: { tier: TierView }) {
  const locale = useLocale();
  return <>{pickText(tier.nameEn, tier.nameHi, locale)}</>;
}

/** /pandit/rewards: milestone tier, progress to the next, and the tiers earned. Display and bonus only. */
export function PanditRewardsView({
  api = rewardsApi,
}: {
  api?: Pick<RewardsApi, "panditRewards">;
}) {
  const t = useTranslations("panditRewards");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const load = useCallback(() => api.panditRewards(), [api]);
  const { state, reload } = useResource<PanditRewards>(load);

  let body;
  if (state.status === "loading") body = <ListSkeleton rows={3} label={t("loading")} />;
  else if (state.status === "error")
    body = (
      <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
        {t("loadError")} {describe(state.error)}
      </ErrorNotice>
    );
  else {
    const r = state.data;
    const perks = (tier: TierView) => pickText(tier.perksEn, tier.perksHi, locale);
    body = (
      <div className="flex flex-col gap-6">
        <Card variant="cream" className="flex flex-col gap-4" data-testid="tier-progress">
          <div className="flex flex-wrap items-center gap-3">
            <AwardIcon aria-hidden="true" className="size-8 text-ctx-accent" />
            <div>
              <p className="type-label text-ctx-muted">{t("currentTier")}</p>
              <p className="type-h2 text-ctx-heading" data-testid="current-tier">
                {r.currentTier ? <TierName tier={r.currentTier} /> : t("noTier")}
              </p>
            </div>
          </div>
          <p className="type-body text-ctx-body">
            {t("completed", { count: r.completedBookings })}
          </p>
          {r.nextTier ? (
            <>
              <Progress percent={r.progressPercent} label={t("progressLabel")} />
              <p className="type-body-sm text-ctx-body" data-testid="next-tier">
                {t("toNext", {
                  count: r.remainingToNext,
                  tier: pickText(r.nextTier.nameEn, r.nextTier.nameHi, locale),
                })}
              </p>
            </>
          ) : (
            <p className="type-body-sm text-ctx-body">{t("topTier")}</p>
          )}
          {r.currentTier && perks(r.currentTier) ? (
            <p className="type-body-sm text-ctx-body">{perks(r.currentTier)}</p>
          ) : null}
          <p className="type-body-sm text-ctx-muted">{t("note")}</p>
        </Card>

        <section className="flex flex-col gap-3" aria-labelledby="achieved-h">
          <h2 id="achieved-h" className="type-h3 text-ctx-heading">
            {t("achievedTitle")}
          </h2>
          {r.achieved.length === 0 ? (
            <p className="type-body text-ctx-muted">{t("achievedEmpty")}</p>
          ) : (
            <ul className="flex flex-col gap-3" data-testid="achieved-list">
              {r.achieved.map((a) => (
                <li key={a.id}>
                  <Card className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="type-label text-ctx-heading">
                        <TierName tier={a} /> · {t("atBookings", { count: a.threshold })}
                      </p>
                      <p className="type-body-sm text-ctx-muted">
                        {formatDateTimeIst(a.achievedAt, locale)}
                      </p>
                    </div>
                    {a.bonusPaise > 0 ? (
                      <Badge
                        variant={a.bonusStatus === "credited" ? "success" : "warning"}
                      >
                        {t("bonus", { amount: formatMoney(a.bonusPaise) })}
                        {a.bonusStatus
                          ? ` · ${labelOr(t, `bonusStatus.${a.bonusStatus}`, a.bonusStatus)}`
                          : ""}
                      </Badge>
                    ) : null}
                  </Card>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="flex flex-col gap-3" aria-labelledby="ladder-h">
          <h2 id="ladder-h" className="type-h3 text-ctx-heading">
            {t("ladderTitle")}
          </h2>
          <ul className="flex flex-col gap-2" data-testid="tier-ladder">
            {r.tiers.map((tier) => (
              <li
                key={tier.id}
                className="flex flex-wrap items-baseline justify-between gap-2 type-body text-ctx-body"
              >
                <span>
                  <TierName tier={tier} /> · {t("atBookings", { count: tier.threshold })}
                </span>
                <span className="type-body-sm text-ctx-muted">
                  {tier.bonusPaise > 0
                    ? t("bonus", { amount: formatMoney(tier.bonusPaise) })
                    : perks(tier)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    );
  }
  return (
    <PanditShell title={t("title")} lead={t("lead")}>
      {body}
    </PanditShell>
  );
}
