"use client";

import { useTranslations } from "next-intl";
import { Tabs } from "@/components/phase9/tabs";
import { trustOpsApi, type TrustOpsApi } from "@/lib/api/trust-ops";
import {
  PenaltiesTab,
  RulesTab,
  ShopsTab,
  useCanDecidePenalties,
} from "./trust-ops-admin";
import { TrustAdmin } from "./trust-admin";

type Api = Pick<
  TrustOpsApi,
  | "shops"
  | "createShop"
  | "shopOutcome"
  | "cancelShop"
  | "penalties"
  | "decide"
  | "rules"
  | "saveRules"
  | "runAnomalies"
>;

/** /admin/trust: the flag queue plus mystery shops, penalties and the rules (`trust.review`). */
export function TrustTabs({ ops = trustOpsApi }: { ops?: Api }) {
  const t = useTranslations("adminTrustOps");
  const canDecide = useCanDecidePenalties();
  return (
    <Tabs
      label={t("tabs.label")}
      tabs={[
        { key: "flags", label: t("tabs.flags"), render: () => <TrustAdmin /> },
        { key: "shops", label: t("tabs.shops"), render: () => <ShopsTab api={ops} /> },
        {
          key: "penalties",
          label: t("tabs.penalties"),
          render: () => <PenaltiesTab api={ops} canDecide={canDecide} />,
        },
        { key: "rules", label: t("tabs.rules"), render: () => <RulesTab api={ops} /> },
      ]}
    />
  );
}
