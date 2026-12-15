"use client";

import { useTranslations } from "next-intl";
import { useCallback } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useResource } from "@/components/account/use-resource";
import { PlaceholderBanner } from "@/components/phase9/placeholder-banner";
import { Tabs } from "@/components/phase9/tabs";
import {
  adminPayoutsApi,
  type AdminPayoutsApi,
  type PayoutConfigAnswer,
} from "@/lib/api/payouts";
import { BatchesTab } from "./payouts-batches";
import { PayoutsConfigTab } from "./payouts-config";
import { DeductionsTab, EarningsTab, LedgerTab, PayoutsTab } from "./payouts-lists";

type Api = Pick<
  AdminPayoutsApi,
  | "config"
  | "saveConfig"
  | "batches"
  | "buildBatch"
  | "batch"
  | "approve"
  | "cancel"
  | "payouts"
  | "retry"
  | "earnings"
  | "deductions"
  | "waive"
  | "ledger"
  | "ledgerBalance"
>;

/**
 * /admin/payouts: the payout console (`payouts.manage`). Money moves only when a draft batch is
 * approved here. The banner shows while the share, hold and minimum are still the placeholders.
 */
export function PayoutsAdmin({ api = adminPayoutsApi }: { api?: Api }) {
  const t = useTranslations("adminPayouts");
  const describe = useIdentityErrorMessage();
  const load = useCallback(() => api.config(), [api]);
  const { state, reload, refresh } = useResource<PayoutConfigAnswer>(load);

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="type-h1 text-ctx-heading">{t("title")}</h1>
        <p className="mt-3 max-w-2xl type-lead text-ctx-body">{t("lead")}</p>
      </header>
      {state.status === "loading" ? <ListSkeleton rows={1} label={t("loading")} /> : null}
      {state.status === "error" ? (
        <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
          {t("loadError")} {describe(state.error)}
        </ErrorNotice>
      ) : null}
      {state.status === "ready" && state.data.isPlaceholder ? (
        <PlaceholderBanner title={t("placeholderTitle")} body={t("placeholderBody")} />
      ) : null}
      <Tabs
        label={t("tabs.label")}
        tabs={[
          {
            key: "batches",
            label: t("tabs.batches"),
            render: () => <BatchesTab api={api} />,
          },
          {
            key: "payouts",
            label: t("tabs.payouts"),
            render: () => <PayoutsTab api={api} />,
          },
          {
            key: "earnings",
            label: t("tabs.earnings"),
            render: () => <EarningsTab api={api} />,
          },
          {
            key: "deductions",
            label: t("tabs.deductions"),
            render: () => <DeductionsTab api={api} />,
          },
          {
            key: "ledger",
            label: t("tabs.ledger"),
            render: () => <LedgerTab api={api} />,
          },
          {
            key: "config",
            label: t("tabs.config"),
            render: () =>
              state.status === "ready" ? (
                <PayoutsConfigTab config={state.data} api={api} onSaved={refresh} />
              ) : (
                <p className="type-body text-ctx-muted">{t("configUnavailable")}</p>
              ),
          },
        ]}
      />
    </div>
  );
}
