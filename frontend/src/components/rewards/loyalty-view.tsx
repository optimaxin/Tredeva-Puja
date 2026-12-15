"use client";

import { useLocale, useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { rewardsApi, type MyLoyalty, type RewardsApi } from "@/lib/api/rewards";
import { formatDateTimeIst } from "@/lib/bookings/time";
import { labelOr } from "@/components/phase9/labels";
import { ListFrame } from "@/components/phase9/list-frame";
import { usePagedList } from "@/components/phase9/use-paged-list";

/** /account/loyalty: the points balance (a sum of the ledger, never stored) and its history. */
export function LoyaltyView({ api = rewardsApi }: { api?: Pick<RewardsApi, "loyalty"> }) {
  const t = useTranslations("loyalty");
  const locale = useLocale();
  const list = usePagedList<MyLoyalty["items"][number], MyLoyalty>("loyalty", (cursor) =>
    api.loyalty({ cursor }),
  );
  return (
    <div className="flex flex-col gap-6">
      <Card variant="cream" className="flex flex-col gap-2" data-testid="loyalty-balance">
        <p className="type-label text-ctx-muted">{t("balance")}</p>
        <p className="type-h1 text-ctx-heading">
          {list.head ? t("points", { count: list.head.balance }) : "…"}
        </p>
        <p className="type-body-sm text-ctx-body">{t("how")}</p>
        <div>
          <Button asChild variant="secondary-light" size="sm">
            <Link href="/account/referral">{t("referralCta")}</Link>
          </Button>
        </div>
      </Card>
      <h2 className="type-h3 text-ctx-heading">{t("history")}</h2>
      <ListFrame
        state={list.state}
        retry={list.retry}
        more={list.more}
        moreBusy={list.moreBusy}
        moreError={list.moreError}
        empty={t("empty")}
        render={(items) => (
          <ul className="flex flex-col gap-3" data-testid="loyalty-history">
            {items.map((e) => (
              <li key={e.id}>
                <Card className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="type-label text-ctx-heading">
                      {labelOr(t, `reasons.${e.reason}`, e.reason)}
                    </p>
                    <p className="type-body-sm text-ctx-muted">
                      {formatDateTimeIst(e.createdAt, locale)}
                    </p>
                  </div>
                  <Badge variant={e.points >= 0 ? "success" : "warning"}>
                    {e.points >= 0 ? "+" : "−"}
                    {Math.abs(e.points)}
                  </Badge>
                </Card>
              </li>
            ))}
          </ul>
        )}
      />
    </div>
  );
}
