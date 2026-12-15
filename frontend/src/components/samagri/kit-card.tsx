"use client";

import { PackageCheckIcon, PackageIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import type { BookingSamagriKit } from "@/lib/api/samagri";
import { pickText } from "@/lib/catalog/format";

/** The samagri kit of a booking's puja on the customer's booking page. Shown only when the puja has a kit. */
export function SamagriKitCard({ kit }: { kit: BookingSamagriKit }) {
  const t = useTranslations("samagriKit");
  const locale = useLocale();
  const collected = kit.status === "collected";
  return (
    <Card className="flex flex-col gap-4" data-testid="samagri-kit">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="flex items-center gap-2 type-h3 text-ctx-heading">
          {collected ? (
            <PackageCheckIcon aria-hidden="true" className="size-6 text-ctx-accent" />
          ) : (
            <PackageIcon aria-hidden="true" className="size-6 text-ctx-accent" />
          )}
          {t("title")}
        </h2>
        <Badge variant={collected ? "success" : "warning"}>
          {t(`status.${kit.status}`)}
        </Badge>
      </div>
      <p className="type-body text-ctx-body">
        {pickText(kit.nameEn, kit.nameHi, locale)} ·{" "}
        {collected ? t("collectedBody") : t("pendingBody")}
      </p>
      {kit.items.length > 0 ? (
        <ul
          className="flex flex-col gap-1 type-body-sm text-ctx-body"
          aria-label={t("items")}
        >
          {kit.items.map((i, n) => (
            <li key={`${i.nameEn}-${n}`} className="flex justify-between gap-3">
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {pickText(i.nameEn, i.nameHi, locale)}
              </span>
              <span className="text-ctx-muted">
                {i.qty} {i.unit}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}
