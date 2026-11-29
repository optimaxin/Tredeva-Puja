"use client";

import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  SuccessNotice,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useResource } from "@/components/account/use-resource";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import {
  adminTemplesApi as defaultApi,
  type AdminTemplesApi,
} from "@/lib/api/admin-temples";
import { formatMoney, parseRupeesToPaise } from "@/lib/bookings/money";
import { paiseToRupeesText } from "@/lib/admin/config-form";
import { slugify } from "@/lib/temples/admin-form";
import type { AdminOffering, AdminOfferingFields } from "@/lib/temples/types";
import { TempleAdminFrame } from "./temple-admin-frame";

type Api = Pick<AdminTemplesApi, "temples" | "offerings">;

interface Draft {
  name: string;
  nameHi: string;
  slug: string;
  description: string;
  descriptionHi: string;
  kind: "fixed" | "custom";
  amount: string;
  min: string;
  max: string;
  sort: string;
  isActive: boolean;
}

const blank: Draft = {
  name: "",
  nameHi: "",
  slug: "",
  description: "",
  descriptionHi: "",
  kind: "fixed",
  amount: "",
  min: "",
  max: "",
  sort: "0",
  isActive: true,
};

const toDraft = (o: AdminOffering): Draft => ({
  name: o.name,
  nameHi: o.nameHi ?? "",
  slug: o.slug,
  description: o.description ?? "",
  descriptionHi: o.descriptionHi ?? "",
  kind: o.amountPaise === null ? "custom" : "fixed",
  amount: o.amountPaise === null ? "" : paiseToRupeesText(o.amountPaise),
  min: paiseToRupeesText(o.minPaise),
  max: paiseToRupeesText(o.maxPaise),
  sort: String(o.sort),
  isActive: o.isActive,
});

/** The request body, or the first problem key. A fixed offering sends min = max = the amount. */
export function draftToFields(
  d: Draft,
):
  | { ok: true; fields: AdminOfferingFields }
  | { ok: false; problem: "name" | "slug" | "amount" | "range" | "sort" } {
  if (d.name.trim() === "") return { ok: false, problem: "name" };
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(d.slug)) return { ok: false, problem: "slug" };
  if (!/^\d{1,4}$/.test(d.sort)) return { ok: false, problem: "sort" };
  let amountPaise: number | null = null;
  let minPaise: number | undefined;
  let maxPaise: number | undefined;
  if (d.kind === "fixed") {
    // A fixed offering sends only the amount (the API pins min = max = amount and refuses min/max with it).
    amountPaise = parseRupeesToPaise(d.amount);
    if (amountPaise === null) return { ok: false, problem: "amount" };
  } else {
    const min = parseRupeesToPaise(d.min);
    const max = parseRupeesToPaise(d.max);
    if (min === null || max === null || min > max) return { ok: false, problem: "range" };
    minPaise = min;
    maxPaise = max;
  }
  return {
    ok: true,
    fields: {
      slug: d.slug,
      name: d.name.trim(),
      nameHi: d.nameHi.trim() || null,
      description: d.description.trim() || null,
      descriptionHi: d.descriptionHi.trim() || null,
      amountPaise,
      ...(minPaise !== undefined && maxPaise !== undefined ? { minPaise, maxPaise } : {}),
      isActive: d.isActive,
      sort: Number(d.sort),
    },
  };
}

function OfferingForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: Draft;
  submitLabel: string;
  onSubmit: (fields: AdminOfferingFields) => Promise<void>;
  onCancel?: () => void;
}) {
  const t = useTranslations("adminTemples.offerings.form");
  const describe = useIdentityErrorMessage();
  const [d, setD] = useState<Draft>(initial);
  const [slugTouched, setSlugTouched] = useState(initial.slug !== "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const parsed = draftToFields(d);
  const problem = shown && !parsed.ok ? parsed.problem : null;
  const set = (patch: Partial<Draft>) => setD((prev) => ({ ...prev, ...patch }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setShown(true);
    if (!parsed.ok) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(parsed.fields);
    } catch (err) {
      setError(describe(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="grid gap-4 md:grid-cols-2">
      <Field
        label={t("name")}
        error={problem === "name" ? t("problem.name") : undefined}
        required
      >
        {(p) => (
          <Input
            {...p}
            value={d.name}
            maxLength={120}
            onChange={(e) =>
              set({
                name: e.target.value,
                ...(slugTouched ? {} : { slug: slugify(e.target.value) }),
              })
            }
          />
        )}
      </Field>
      <Field label={t("nameHi")}>
        {(p) => (
          <Input
            {...p}
            lang="hi"
            value={d.nameHi}
            maxLength={120}
            onChange={(e) => set({ nameHi: e.target.value })}
          />
        )}
      </Field>
      <Field
        label={t("slug")}
        error={problem === "slug" ? t("problem.slug") : undefined}
        required
      >
        {(p) => (
          <Input
            {...p}
            value={d.slug}
            maxLength={80}
            onChange={(e) => {
              setSlugTouched(true);
              set({ slug: e.target.value.toLowerCase() });
            }}
          />
        )}
      </Field>
      <Field label={t("sort")} error={problem === "sort" ? t("problem.sort") : undefined}>
        {(p) => (
          <Input
            {...p}
            inputMode="numeric"
            value={d.sort}
            onChange={(e) => set({ sort: e.target.value })}
          />
        )}
      </Field>
      <Field label={t("kind")}>
        {(p) => (
          <Select
            {...p}
            value={d.kind}
            onChange={(e) =>
              set({ kind: e.target.value === "custom" ? "custom" : "fixed" })
            }
          >
            <option value="fixed">{t("kindFixed")}</option>
            <option value="custom">{t("kindCustom")}</option>
          </Select>
        )}
      </Field>
      {d.kind === "fixed" ? (
        <Field
          label={t("amount")}
          error={problem === "amount" ? t("problem.amount") : undefined}
          required
        >
          {(p) => (
            <Input
              {...p}
              inputMode="decimal"
              value={d.amount}
              onChange={(e) => set({ amount: e.target.value })}
            />
          )}
        </Field>
      ) : (
        <div className="grid grid-cols-2 gap-4">
          <Field
            label={t("min")}
            error={problem === "range" ? t("problem.range") : undefined}
            required
          >
            {(p) => (
              <Input
                {...p}
                inputMode="decimal"
                value={d.min}
                onChange={(e) => set({ min: e.target.value })}
              />
            )}
          </Field>
          <Field label={t("max")} required>
            {(p) => (
              <Input
                {...p}
                inputMode="decimal"
                value={d.max}
                onChange={(e) => set({ max: e.target.value })}
              />
            )}
          </Field>
        </div>
      )}
      <Field label={t("description")} className="md:col-span-2">
        {(p) => (
          <Textarea
            {...p}
            value={d.description}
            maxLength={1000}
            onChange={(e) => set({ description: e.target.value })}
          />
        )}
      </Field>
      <Field label={t("descriptionHi")} className="md:col-span-2">
        {(p) => (
          <Textarea
            {...p}
            lang="hi"
            value={d.descriptionHi}
            maxLength={1000}
            onChange={(e) => set({ descriptionHi: e.target.value })}
          />
        )}
      </Field>
      <label className="flex min-h-11 items-center gap-3 type-body text-ctx-heading md:col-span-2">
        <input
          type="checkbox"
          checked={d.isActive}
          onChange={(e) => set({ isActive: e.target.checked })}
          className="size-5 accent-gold"
        />
        {t("active")}
      </label>
      <div className="flex flex-col gap-3 md:col-span-2">
        {error ? <ErrorNotice>{error}</ErrorNotice> : null}
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button
            type="submit"
            variant="primary-light"
            loading={busy}
            loadingLabel={t("saving")}
          >
            {submitLabel}
          </Button>
          {onCancel ? (
            <Button type="button" variant="secondary-light" onClick={onCancel}>
              {t("cancel")}
            </Button>
          ) : null}
        </div>
      </div>
    </form>
  );
}

/** /admin/temples/<id>/offerings: create, edit, switch off and delete the offering types (`temples.manage`). */
export function TempleOfferingsAdmin({
  id,
  api = defaultApi,
}: {
  id: string;
  api?: Api;
}) {
  const t = useTranslations("adminTemples.offerings");
  const describe = useIdentityErrorMessage();
  const load = useCallback(() => api.offerings.list(id), [api, id]);
  const { state, reload, refresh } = useResource(load);
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);

  async function remove(o: AdminOffering) {
    setError(null);
    setConfirming(null);
    try {
      await api.offerings.remove(id, o.id);
      await refresh();
      setNotice(t("deleted", { name: o.name }));
    } catch (e) {
      setError(describe(e));
    }
  }

  return (
    <TempleAdminFrame id={id} api={api}>
      {() => (
        <div className="flex flex-col gap-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="type-h2 text-ctx-heading">{t("title")}</h2>
            <Button variant="primary-light" onClick={() => setEditing("new")}>
              {t("new")}
            </Button>
          </div>
          <p className="max-w-2xl type-body text-ctx-body">{t("lead")}</p>
          <SuccessNotice message={notice} />
          {error ? <ErrorNotice>{error}</ErrorNotice> : null}
          {editing === "new" ? (
            <Card data-testid="offering-new">
              <OfferingForm
                initial={blank}
                submitLabel={t("create")}
                onCancel={() => setEditing(null)}
                onSubmit={async (fields) => {
                  await api.offerings.create(id, fields);
                  await refresh();
                  setEditing(null);
                  setNotice(t("created"));
                }}
              />
            </Card>
          ) : null}
          {state.status === "loading" ? <ListSkeleton label={t("loading")} /> : null}
          {state.status === "error" ? (
            <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
              {t("loadError")} {describe(state.error)}
            </ErrorNotice>
          ) : null}
          {state.status === "ready" && state.data.items.length === 0 ? (
            <Card variant="cream" data-testid="offerings-admin-empty">
              <p className="type-body text-ctx-body">{t("empty")}</p>
            </Card>
          ) : null}
          {state.status === "ready" ? (
            <ul className="flex max-w-3xl flex-col gap-4">
              {state.data.items.map((o) => (
                <li key={o.id}>
                  <Card className="flex flex-col gap-3" data-testid={`offering-${o.id}`}>
                    {editing === o.id ? (
                      <OfferingForm
                        initial={toDraft(o)}
                        submitLabel={t("save")}
                        onCancel={() => setEditing(null)}
                        onSubmit={async (fields) => {
                          await api.offerings.update(id, o.id, fields);
                          await refresh();
                          setEditing(null);
                          setNotice(t("saved"));
                        }}
                      />
                    ) : (
                      <>
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <h3 className="type-h3 [overflow-wrap:anywhere] text-ctx-heading">
                            {o.name}
                          </h3>
                          <Badge variant={o.isActive ? "success" : "neutral"}>
                            {o.isActive ? t("on") : t("off")}
                          </Badge>
                        </div>
                        <p className="type-body text-ctx-body">
                          {o.amountPaise !== null
                            ? formatMoney(o.amountPaise)
                            : t("range", {
                                min: formatMoney(o.minPaise),
                                max: formatMoney(o.maxPaise),
                              })}
                        </p>
                        <div className="flex flex-col gap-2 sm:flex-row">
                          <Button
                            variant="secondary-light"
                            size="sm"
                            onClick={() => setEditing(o.id)}
                          >
                            {t("edit")}
                          </Button>
                          {confirming === o.id ? (
                            <>
                              <Button
                                variant="primary-light"
                                size="sm"
                                onClick={() => void remove(o)}
                              >
                                {t("confirmDelete")}
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setConfirming(null)}
                              >
                                {t("keep")}
                              </Button>
                            </>
                          ) : (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setConfirming(o.id)}
                            >
                              {t("delete")}
                            </Button>
                          )}
                        </div>
                      </>
                    )}
                  </Card>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}
    </TempleAdminFrame>
  );
}
