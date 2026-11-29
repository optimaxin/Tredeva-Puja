"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useState, type FormEvent } from "react";
import { ErrorNotice, SuccessNotice } from "@/components/account/feedback";
import { useApiAction } from "@/components/pandit/use-api-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Textarea } from "@/components/ui/field";
import { formatMoney } from "@/lib/bookings/money";
import {
  buildOfferingTextPatch,
  type OfferingTextDraft,
} from "@/lib/temple-portal/direct";
import type { PortalOffering } from "@/lib/temple-portal/types";
import { pickName } from "@/lib/temples/format";
import { EmptyState, LoadBoundary, PendingRequests, WriteNotice } from "./common";
import { useTemplePortal } from "./portal-context";
import { RequestSheet, type RequestTarget } from "./request-sheet";
import { TempleShell } from "./temple-shell";
import { useLoad } from "./use-load";

function amountText(
  o: PortalOffering,
  t: (k: "custom", v: { min: string; max: string }) => string,
): string {
  return o.amountPaise !== null
    ? formatMoney(o.amountPaise)
    : t("custom", { min: formatMoney(o.minPaise), max: formatMoney(o.maxPaise) });
}

const rupees = (paise: number) => String(paise / 100);

function EditText({
  offering,
  onSaved,
  onCancel,
}: {
  offering: PortalOffering;
  onSaved: (o: PortalOffering) => void;
  onCancel: () => void;
}) {
  const t = useTranslations("templePortal.offerings");
  const { api } = useTemplePortal();
  const { busy, error, run } = useApiAction();
  const initial: OfferingTextDraft = {
    name: offering.name,
    nameHi: offering.nameHi ?? "",
    description: offering.description ?? "",
    descriptionHi: offering.descriptionHi ?? "",
  };
  const [d, setD] = useState(initial);
  const [shown, setShown] = useState(false);
  const built = buildOfferingTextPatch(initial, d);
  const problem = shown && !built.ok ? built.problem : null;
  const set = (patch: Partial<OfferingTextDraft>) => setD((p) => ({ ...p, ...patch }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setShown(true);
    if (!built.ok) return;
    const r = await run(() => api.offerings.update(offering.id, built.patch));
    if (r.ok) onSaved(r.value);
  }

  return (
    <form
      noValidate
      onSubmit={submit}
      className="flex flex-col gap-4"
      data-testid="edit-offering"
    >
      <p className="type-body-sm text-ctx-muted">{t("editExplain")}</p>
      <Field
        label={t("name")}
        required
        error={problem === "name" ? t("problem.name") : undefined}
      >
        {(p) => (
          <Input
            {...p}
            maxLength={120}
            value={d.name}
            onChange={(e) => set({ name: e.target.value })}
          />
        )}
      </Field>
      <Field label={t("nameHi")}>
        {(p) => (
          <Input
            {...p}
            lang="hi"
            maxLength={120}
            value={d.nameHi}
            onChange={(e) => set({ nameHi: e.target.value })}
          />
        )}
      </Field>
      <Field
        label={t("description")}
        error={problem === "long" ? t("problem.long") : undefined}
      >
        {(p) => (
          <Textarea
            {...p}
            maxLength={1000}
            value={d.description}
            onChange={(e) => set({ description: e.target.value })}
          />
        )}
      </Field>
      <Field label={t("descriptionHi")}>
        {(p) => (
          <Textarea
            {...p}
            lang="hi"
            maxLength={1000}
            value={d.descriptionHi}
            onChange={(e) => set({ descriptionHi: e.target.value })}
          />
        )}
      </Field>
      {problem === "nothing" ? (
        <p role="alert" className="type-body-sm text-ctx-error">
          {t("problem.nothing")}
        </p>
      ) : null}
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={busy}>
          {busy ? t("saving") : t("save")}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}

function OfferingCard({
  offering,
  onChanged,
  onRequestAmount,
}: {
  offering: PortalOffering;
  onChanged: () => void;
  onRequestAmount: (target: RequestTarget) => void;
}) {
  const t = useTranslations("templePortal.offerings");
  const locale = useLocale();
  const { api, caps } = useTemplePortal();
  const { busy, error, run } = useApiAction();
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const name = pickName(offering.name, offering.nameHi, locale);

  async function toggle() {
    const next = !offering.isActive;
    const r = await run(() => api.offerings.update(offering.id, { isActive: next }));
    if (r.ok) {
      setNotice(next ? t("resumed") : t("paused"));
      onChanged();
    }
  }

  const target: RequestTarget = {
    id: offering.id,
    label: name,
    currentAmount:
      offering.amountPaise !== null
        ? { mode: "fixed", amount: rupees(offering.amountPaise), min: "", max: "" }
        : {
            mode: "custom",
            amount: "",
            min: rupees(offering.minPaise),
            max: rupees(offering.maxPaise),
          },
  };

  return (
    <Card className="flex flex-col gap-4" data-testid={`offering-${offering.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="type-h3 [overflow-wrap:anywhere] text-ctx-heading">{name}</h2>
          <p className="type-body text-ctx-body">
            {amountText(offering, (k, v) => t(k, v))}
          </p>
        </div>
        <Badge variant={offering.isActive ? "success" : "neutral"}>
          {offering.isActive ? t("active") : t("pausedBadge")}
        </Badge>
      </div>
      {offering.description ? (
        <p className="type-body-sm [overflow-wrap:anywhere] text-ctx-muted">
          {locale === "hi" && offering.descriptionHi
            ? offering.descriptionHi
            : offering.description}
        </p>
      ) : null}
      <PendingRequests refs={offering.pendingRequests} />
      <SuccessNotice message={notice} />
      {editing ? (
        <EditText
          offering={offering}
          onCancel={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            setNotice(t("textSaved"));
            onChanged();
          }}
        />
      ) : caps.canDecide ? (
        <div className="flex flex-wrap gap-3">
          <Button
            type="button"
            variant="secondary-light"
            size="sm"
            disabled={!caps.canWriteNow || busy}
            onClick={() => void toggle()}
          >
            {offering.isActive ? t("pause") : t("resume")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!caps.canWriteNow}
            onClick={() => setEditing(true)}
          >
            {t("editText")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!caps.canWriteNow}
            onClick={() => onRequestAmount(target)}
          >
            {t("requestAmount")}
          </Button>
        </div>
      ) : null}
      {offering.isActive && caps.canDecide ? (
        <p className="type-body-sm text-ctx-muted">{t("pauseExplain")}</p>
      ) : null}
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
    </Card>
  );
}

/** /temple-portal/offerings: pause/resume and edit text directly; amounts and new offerings by request. */
export function OfferingsView() {
  const t = useTranslations("templePortal.offerings");
  const { api, caps } = useTemplePortal();
  const load = useCallback(() => api.offerings.list(), [api]);
  const { state, reload, refresh } = useLoad(load);
  const [creating, setCreating] = useState(false);
  const [amountFor, setAmountFor] = useState<RequestTarget | null>(null);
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
                {items.map((o) => (
                  <li key={o.id} className="min-w-0">
                    <OfferingCard
                      offering={o}
                      onChanged={() => void refresh()}
                      onRequestAmount={setAmountFor}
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
        kind="offering_create"
        onFiled={() => {
          setNotice(t("requestFiled"));
          void refresh();
        }}
      />
      <RequestSheet
        open={amountFor !== null}
        onOpenChange={(o) => !o && setAmountFor(null)}
        kind="offering_change_amount"
        target={amountFor ?? undefined}
        onFiled={() => {
          setNotice(t("requestFiled"));
          void refresh();
        }}
      />
    </TempleShell>
  );
}
