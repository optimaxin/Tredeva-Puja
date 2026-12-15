"use client";

import { useTranslations } from "next-intl";
import { Tabs } from "@/components/phase9/tabs";
import { adminSamagriApi, type AdminSamagriApi } from "@/lib/api/samagri";
import { KitsTab, PointsTab } from "./samagri-catalog";
import { StockTab, UnitsTab } from "./samagri-stock";

/** /admin/samagri: kits, pickup points, stock and signed units with printable labels (`samagri.manage`). */
export function SamagriAdmin({ api = adminSamagriApi }: { api?: AdminSamagriApi }) {
  const t = useTranslations("adminSamagri");
  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="type-h1 text-ctx-heading">{t("title")}</h1>
        <p className="mt-3 max-w-2xl type-lead text-ctx-body">{t("lead")}</p>
      </header>
      <Tabs
        label={t("tabs.label")}
        tabs={[
          { key: "kits", label: t("tabs.kits"), render: () => <KitsTab api={api} /> },
          {
            key: "points",
            label: t("tabs.points"),
            render: () => <PointsTab api={api} />,
          },
          { key: "stock", label: t("tabs.stock"), render: () => <StockTab api={api} /> },
          { key: "units", label: t("tabs.units"), render: () => <UnitsTab api={api} /> },
        ]}
      />
    </div>
  );
}
