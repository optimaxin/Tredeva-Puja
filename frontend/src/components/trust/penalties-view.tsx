"use client";

import { useLocale, useTranslations } from "next-intl";
import { PanditShell } from "@/components/pandit/pandit-shell";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { labelOr } from "@/components/phase9/labels";
import { ListFrame } from "@/components/phase9/list-frame";
import { usePagedList } from "@/components/phase9/use-paged-list";
import {
  panditPenaltiesApi,
  type PanditPenalty,
  type PanditPenaltiesApi,
  type PenaltyKind,
} from "@/lib/api/trust-ops";
import { formatMoney } from "@/lib/bookings/money";
import { formatDateTimeIst } from "@/lib/bookings/time";

const TONE: Record<PenaltyKind, "warning" | "error"> = {
  warning: "warning",
  suspension: "error",
  deactivation: "error",
};

/** /pandit/penalties: warnings and penalties with the reason. Never who proposed or approved them. */
export function PenaltiesView({
  api = panditPenaltiesApi,
}: {
  api?: Pick<PanditPenaltiesApi, "list">;
}) {
  const t = useTranslations("panditPenalties");
  const locale = useLocale();
  const list = usePagedList<PanditPenalty>("penalties", (cursor) => api.list({ cursor }));
  return (
    <PanditShell title={t("title")} lead={t("lead")}>
      <ListFrame
        state={list.state}
        retry={list.retry}
        more={list.more}
        moreBusy={list.moreBusy}
        moreError={list.moreError}
        empty={t("empty")}
        render={(items) => (
          <ul className="flex flex-col gap-3" data-testid="penalty-list">
            {items.map((p) => (
              <li key={p.id}>
                <Card className="flex flex-col gap-3" data-testid={`penalty-${p.id}`}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="type-h3 text-ctx-heading">
                      {labelOr(t, `kind.${p.kind}`, p.kind)} ·{" "}
                      {t("step", { step: p.step })}
                    </h2>
                    <Badge variant={TONE[p.kind] ?? "warning"}>
                      {formatDateTimeIst(p.decidedAt, locale)}
                    </Badge>
                  </div>
                  <p className="type-body [overflow-wrap:anywhere] whitespace-pre-wrap text-ctx-body">
                    {p.reason}
                  </p>
                  {p.deductionPaise > 0 ? (
                    <p className="type-body-sm text-ctx-muted">
                      {t("deduction", { amount: formatMoney(p.deductionPaise) })}
                    </p>
                  ) : null}
                </Card>
              </li>
            ))}
          </ul>
        )}
      />
      <p className="mt-6 type-body-sm text-ctx-muted">{t("appeal")}</p>
    </PanditShell>
  );
}
