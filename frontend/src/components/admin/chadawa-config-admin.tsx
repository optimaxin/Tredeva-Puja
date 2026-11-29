"use client";

import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useResource } from "@/components/account/use-resource";
import { Card } from "@/components/ui/card";
import {
  adminTemplesApi as defaultApi,
  type AdminTemplesApi,
} from "@/lib/api/admin-temples";
import type { ConfigResponse } from "@/lib/api/admin-bookings";
import { ChadawaTaxSection } from "./chadawa-tax-section";
import { ConfigPanel } from "./pricing-admin";
import { TAX_KEYS } from "@/lib/temples/tax";

/**
 * /admin/chadawa/config: the convenience fee and the offering limits (versioned; every save is a new
 * version and stays a placeholder until "confirmed by business" is ticked). The same generic editor
 * as the pricing config: *Bps shows as a percent and *Paise as rupees. Needs `temples.manage`.
 */
export function ChadawaConfigAdmin({
  api = defaultApi,
}: {
  api?: Pick<AdminTemplesApi, "chadawaConfig">;
}) {
  const t = useTranslations("adminTemples.config");
  const describe = useIdentityErrorMessage();
  const load = useCallback(() => api.chadawaConfig.get(), [api]);
  const [taxValid, setTaxValid] = useState(true);
  const { state, reload, refresh } = useResource<ConfigResponse>(load);

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="type-h1 text-ctx-heading">{t("title")}</h1>
        <p className="mt-3 max-w-2xl type-lead text-ctx-body">{t("lead")}</p>
      </header>
      {state.status === "loading" ? <ListSkeleton rows={3} label={t("loading")} /> : null}
      {state.status === "error" ? (
        <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
          {t("loadError")} {describe(state.error)}
        </ErrorNotice>
      ) : null}
      {state.status === "ready" ? (
        <>
          {state.data.active.isPlaceholder ? (
            <div
              role="alert"
              data-testid="chadawa-placeholder"
              className="rounded-lg border border-warning/40 bg-warning/10 p-4 type-body-sm text-warning-ink"
            >
              <p className="type-label">{t("placeholderTitle")}</p>
              <p className="mt-1">{t("placeholderBody")}</p>
            </div>
          ) : null}
          <Card>
            <ConfigPanel
              key={state.data.active.version}
              response={state.data}
              save={api.chadawaConfig.save}
              onSaved={() => void refresh().catch(() => undefined)}
              hiddenKeys={TAX_KEYS}
              saveBlocked={!taxValid}
              renderExtra={(data, setData) => (
                <ChadawaTaxSection
                  data={data}
                  onChange={setData}
                  isPlaceholder={state.data.active.isPlaceholder}
                  onValidChange={setTaxValid}
                />
              )}
            />
          </Card>
        </>
      ) : null}
    </div>
  );
}
