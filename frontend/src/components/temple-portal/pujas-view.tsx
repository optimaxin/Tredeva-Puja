"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import { ErrorNotice, SuccessNotice } from "@/components/account/feedback";
import { useApiAction } from "@/components/pandit/use-api-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import { formatMoney } from "@/lib/bookings/money";
import type { PortalPuja } from "@/lib/temple-portal/types";
import { pickName } from "@/lib/temples/format";
import { EmptyState, LoadBoundary, PendingRequests, WriteNotice } from "./common";
import { useTemplePortal } from "./portal-context";
import { RequestSheet, type RequestTarget } from "./request-sheet";
import { SlotCreateForm } from "./slots-view";
import { TempleShell } from "./temple-shell";
import { useLoad } from "./use-load";

function PujaCard({
  puja,
  onChanged,
  onRequestPrice,
}: {
  puja: PortalPuja;
  onChanged: () => void;
  onRequestPrice: (target: RequestTarget) => void;
}) {
  const t = useTranslations("templePortal.pujas");
  const locale = useLocale();
  const { api, caps } = useTemplePortal();
  const { busy, error, run } = useApiAction();
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const name = pickName(puja.name, puja.nameHi, locale);

  async function toggle() {
    const next = !puja.isActive;
    const r = await run(() => api.pujas.update(puja.id, { isActive: next }));
    if (r.ok) {
      setNotice(next ? t("resumed") : t("paused"));
      onChanged();
    }
  }

  return (
    <Card className="flex flex-col gap-4" data-testid={`puja-${puja.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="type-h3 [overflow-wrap:anywhere] text-ctx-heading">{name}</h2>
          <p className="type-body text-ctx-body">{formatMoney(puja.pricePaise)}</p>
        </div>
        <Badge variant={puja.isActive ? "success" : "neutral"}>
          {puja.isActive ? t("active") : t("pausedBadge")}
        </Badge>
      </div>
      <p className="type-body-sm text-ctx-muted">
        {t("capacity", { count: puja.capacity })} ·{" "}
        {puja.viewingModes.map((m) => t(`mode.${m}`)).join(", ")} ·{" "}
        {t("upcoming", { count: puja.upcomingSlots })}
      </p>
      <PendingRequests refs={puja.pendingRequests} />
      <SuccessNotice message={notice} />
      <div className="flex flex-wrap gap-3">
        <Button asChild variant="secondary-light" size="sm">
          <Link href="/temple-portal/slots">{t("viewSlots")}</Link>
        </Button>
        {caps.canDecide ? (
          <>
            <Button
              type="button"
              variant="secondary-light"
              size="sm"
              disabled={!caps.canWriteNow || busy}
              onClick={() => void toggle()}
            >
              {puja.isActive ? t("pause") : t("resume")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={!caps.canWriteNow}
              aria-expanded={adding}
              onClick={() => setAdding((v) => !v)}
            >
              {t("addSlot")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={!caps.canWriteNow}
              onClick={() =>
                onRequestPrice({
                  id: puja.id,
                  label: name,
                  currentPrice: String(puja.pricePaise / 100),
                })
              }
            >
              {t("requestPrice")}
            </Button>
          </>
        ) : null}
      </div>
      {puja.isActive && caps.canDecide ? (
        <p className="type-body-sm text-ctx-muted">{t("pauseExplain")}</p>
      ) : null}
      {adding && caps.canWriteNow ? (
        <SlotCreateForm
          puja={puja}
          onCancel={() => setAdding(false)}
          onCreated={() => {
            setAdding(false);
            setNotice(t("slotCreated"));
            onChanged();
          }}
        />
      ) : null}
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
    </Card>
  );
}

/** /temple-portal/pujas: pause/resume and new slots directly; new pujas and prices by request. */
export function PujasView() {
  const t = useTranslations("templePortal.pujas");
  const { api, caps } = useTemplePortal();
  const load = useCallback(() => api.pujas.list(), [api]);
  const { state, reload, refresh } = useLoad(load);
  const [creating, setCreating] = useState(false);
  const [priceFor, setPriceFor] = useState<RequestTarget | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <TempleShell
      title={t("title")}
      lead={t("lead")}
      actions={
        caps.canDecide ? (
          <Button
            variant="primary-light"
            disabled={!caps.canWriteNow}
            onClick={() => setCreating(true)}
          >
            {t("requestNew")}
          </Button>
        ) : null
      }
    >
      <div className="flex flex-col gap-6">
        <WriteNotice />
        <SuccessNotice message={notice} />
        <LoadBoundary state={state} onRetry={reload} rows={3}>
          {({ items }) =>
            items.length === 0 ? (
              <EmptyState>{t("empty")}</EmptyState>
            ) : (
              <ul className="grid gap-4 lg:grid-cols-2">
                {items.map((p) => (
                  <li key={p.id} className="min-w-0">
                    <PujaCard
                      puja={p}
                      onChanged={() => void refresh()}
                      onRequestPrice={setPriceFor}
                    />
                  </li>
                ))}
              </ul>
            )
          }
        </LoadBoundary>
      </div>
      <RequestSheet
        open={creating}
        onOpenChange={setCreating}
        kind="puja_create"
        onFiled={() => {
          setNotice(t("requestFiled"));
          void refresh();
        }}
      />
      <RequestSheet
        open={priceFor !== null}
        onOpenChange={(o) => !o && setPriceFor(null)}
        kind="puja_change_price"
        target={priceFor ?? undefined}
        onFiled={() => {
          setNotice(t("requestFiled"));
          void refresh();
        }}
      />
    </TempleShell>
  );
}
