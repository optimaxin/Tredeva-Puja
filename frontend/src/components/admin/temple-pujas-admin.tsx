"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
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
import { adminCatalogApi, type AdminCatalogApi } from "@/lib/api/admin-catalog";
import {
  adminTemplesApi as defaultApi,
  type AdminTemplesApi,
} from "@/lib/api/admin-temples";
import { IdentityApiError } from "@/lib/api/identity";
import { paiseToRupeesText } from "@/lib/admin/config-form";
import { formatMoney, parseRupeesToPaise } from "@/lib/bookings/money";
import { formatDateTimeIst } from "@/lib/bookings/time";
import { isoToIstLocal, istLocalToIso } from "@/lib/temples/admin-form";
import {
  VIEWING_MODES,
  type AdminSlot,
  type AdminSlotFields,
  type AdminTemplePuja,
  type AdminTemplePujaFields,
  type ViewingMode,
} from "@/lib/temples/types";
import { TempleAdminFrame } from "./temple-admin-frame";

type Api = Pick<AdminTemplesApi, "temples" | "pujas" | "slots">;
type CatalogApi = Pick<AdminCatalogApi, "pujas">;

// ------------------------------------------------------------------ slots

interface SlotDraft {
  starts: string;
  ends: string;
  capacity: string;
  streamUrl: string;
  recordingUrl: string;
  status: "open" | "closed";
}

const blankSlot: SlotDraft = {
  starts: "",
  ends: "",
  capacity: "50",
  streamUrl: "",
  recordingUrl: "",
  status: "open",
};

const toSlotDraft = (s: AdminSlot): SlotDraft => ({
  starts: isoToIstLocal(s.startsAt),
  ends: isoToIstLocal(s.endsAt),
  capacity: String(s.capacity),
  streamUrl: s.streamUrl ?? "",
  recordingUrl: s.recordingUrl ?? "",
  status: s.status === "closed" ? "closed" : "open",
});

export function slotDraftToFields(
  d: SlotDraft,
):
  | { ok: true; fields: AdminSlotFields }
  | { ok: false; problem: "times" | "order" | "capacity" } {
  const startsAt = istLocalToIso(d.starts);
  const endsAt = istLocalToIso(d.ends);
  if (!startsAt || !endsAt) return { ok: false, problem: "times" };
  if (endsAt <= startsAt) return { ok: false, problem: "order" };
  if (!/^\d{1,5}$/.test(d.capacity) || Number(d.capacity) < 1)
    return { ok: false, problem: "capacity" };
  return {
    ok: true,
    fields: {
      startsAt,
      endsAt,
      capacity: Number(d.capacity),
      streamUrl: d.streamUrl.trim() || null,
      recordingUrl: d.recordingUrl.trim() || null,
      status: d.status,
    },
  };
}

function SlotForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: SlotDraft;
  submitLabel: string;
  onSubmit: (fields: AdminSlotFields) => Promise<void>;
  onCancel: () => void;
}) {
  const t = useTranslations("adminTemples.pujas.slotForm");
  const describe = useIdentityErrorMessage();
  const [d, setD] = useState(initial);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [streamRejected, setStreamRejected] = useState(false);
  const parsed = slotDraftToFields(d);
  const problem = shown && !parsed.ok ? parsed.problem : null;
  const set = (patch: Partial<SlotDraft>) => setD((p) => ({ ...p, ...patch }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setShown(true);
    if (!parsed.ok) return;
    setBusy(true);
    setError(null);
    setStreamRejected(false);
    try {
      await onSubmit(parsed.fields);
    } catch (err) {
      // The server only accepts unlisted YouTube / LiveKit links: say so on the field, not as a generic error.
      if (err instanceof IdentityApiError && err.code === "STREAM_URL_REJECTED")
        setStreamRejected(true);
      else setError(describe(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      className="grid gap-4 sm:grid-cols-2"
      data-testid="slot-form"
    >
      <Field
        label={t("starts")}
        error={problem === "times" ? t("problem.times") : undefined}
        required
      >
        {(p) => (
          <Input
            {...p}
            type="datetime-local"
            value={d.starts}
            onChange={(e) => set({ starts: e.target.value })}
          />
        )}
      </Field>
      <Field
        label={t("ends")}
        error={problem === "order" ? t("problem.order") : undefined}
        required
      >
        {(p) => (
          <Input
            {...p}
            type="datetime-local"
            value={d.ends}
            onChange={(e) => set({ ends: e.target.value })}
          />
        )}
      </Field>
      <Field
        label={t("capacity")}
        error={problem === "capacity" ? t("problem.capacity") : undefined}
        required
      >
        {(p) => (
          <Input
            {...p}
            inputMode="numeric"
            value={d.capacity}
            onChange={(e) => set({ capacity: e.target.value })}
          />
        )}
      </Field>
      <Field label={t("status")}>
        {(p) => (
          <Select
            {...p}
            value={d.status}
            onChange={(e) =>
              set({ status: e.target.value === "closed" ? "closed" : "open" })
            }
          >
            <option value="open">{t("statusOpen")}</option>
            <option value="closed">{t("statusClosed")}</option>
          </Select>
        )}
      </Field>
      <Field
        label={t("streamUrl")}
        hint={t("streamHint")}
        error={
          streamRejected && d.streamUrl.trim() !== "" ? t("streamRejected") : undefined
        }
        className="sm:col-span-2"
      >
        {(p) => (
          <Input
            {...p}
            type="url"
            inputMode="url"
            autoComplete="off"
            value={d.streamUrl}
            onChange={(e) => {
              setStreamRejected(false);
              set({ streamUrl: e.target.value });
            }}
          />
        )}
      </Field>
      <Field
        label={t("recordingUrl")}
        hint={t("recordingHint")}
        // The API does not say which link it refused; the message sits on the stream link when there is one.
        error={
          streamRejected && d.streamUrl.trim() === "" ? t("streamRejected") : undefined
        }
        className="sm:col-span-2"
      >
        {(p) => (
          <Input
            {...p}
            type="url"
            inputMode="url"
            autoComplete="off"
            value={d.recordingUrl}
            onChange={(e) => {
              setStreamRejected(false);
              set({ recordingUrl: e.target.value });
            }}
          />
        )}
      </Field>
      <div className="flex flex-col gap-3 sm:col-span-2">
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
          <Button type="button" variant="secondary-light" onClick={onCancel}>
            {t("cancel")}
          </Button>
        </div>
      </div>
    </form>
  );
}

function SlotsPanel({
  pujaId,
  api,
}: {
  pujaId: string;
  api: Pick<AdminTemplesApi, "slots">;
}) {
  const t = useTranslations("adminTemples.pujas.slots");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const load = useCallback(() => api.slots.list(pujaId), [api, pujaId]);
  const { state, reload, refresh } = useResource(load);
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function remove(s: AdminSlot) {
    setError(null);
    try {
      await api.slots.remove(pujaId, s.id);
      await refresh();
      setNotice(t("deleted"));
    } catch (e) {
      setError(describe(e));
    }
  }

  return (
    <div
      className="flex flex-col gap-4 border-t border-ctx-line pt-4"
      data-testid={`slots-${pujaId}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h4 className="type-label text-ctx-heading">{t("title")}</h4>
        <Button variant="secondary-light" size="sm" onClick={() => setEditing("new")}>
          {t("new")}
        </Button>
      </div>
      <SuccessNotice message={notice} />
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      {editing === "new" ? (
        <SlotForm
          initial={blankSlot}
          submitLabel={t("create")}
          onCancel={() => setEditing(null)}
          onSubmit={async (fields) => {
            await api.slots.create(pujaId, fields);
            await refresh();
            setEditing(null);
            setNotice(t("created"));
          }}
        />
      ) : null}
      {state.status === "loading" ? <ListSkeleton rows={1} label={t("loading")} /> : null}
      {state.status === "error" ? (
        <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
          {t("loadError")} {describe(state.error)}
        </ErrorNotice>
      ) : null}
      {state.status === "ready" && state.data.items.length === 0 ? (
        <p className="type-body-sm text-ctx-muted">{t("empty")}</p>
      ) : null}
      {state.status === "ready" ? (
        <ul className="flex flex-col gap-3">
          {state.data.items.map((s) => (
            <li
              key={s.id}
              className="rounded-lg border border-ctx-line p-4"
              data-testid={`slot-${s.id}`}
            >
              {editing === s.id ? (
                <SlotForm
                  initial={toSlotDraft(s)}
                  submitLabel={t("save")}
                  onCancel={() => setEditing(null)}
                  onSubmit={async (fields) => {
                    await api.slots.update(pujaId, s.id, fields);
                    await refresh();
                    setEditing(null);
                    setNotice(t("saved"));
                  }}
                />
              ) : (
                <div className="flex flex-col gap-2">
                  <p className="type-body text-ctx-heading">
                    {formatDateTimeIst(s.startsAt, locale)} –{" "}
                    {formatDateTimeIst(s.endsAt, locale)}
                  </p>
                  <p className="type-body-sm text-ctx-muted">
                    {t("seats", { booked: s.booked, capacity: s.capacity })} ·{" "}
                    {t(`status.${s.status}`)} ·{" "}
                    {s.streamUrl ? t("hasStream") : t("noStream")}
                  </p>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    {/* A cancelled slot cannot be edited (saving it would reopen it). */}
                    {s.status !== "cancelled" ? (
                      <Button
                        variant="secondary-light"
                        size="sm"
                        onClick={() => setEditing(s.id)}
                      >
                        {t("edit")}
                      </Button>
                    ) : null}
                    <Button variant="ghost" size="sm" onClick={() => void remove(s)}>
                      {t("delete")}
                    </Button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------------ pujas

interface PujaDraft {
  pujaTypeId: string;
  price: string;
  capacity: string;
  modes: ViewingMode[];
  description: string;
  descriptionHi: string;
  isActive: boolean;
}

const blankPuja: PujaDraft = {
  pujaTypeId: "",
  price: "",
  capacity: "50",
  modes: ["live"],
  description: "",
  descriptionHi: "",
  isActive: true,
};

export function pujaDraftToFields(
  d: PujaDraft,
):
  | { ok: true; fields: AdminTemplePujaFields }
  | { ok: false; problem: "puja" | "price" | "capacity" | "modes" } {
  if (d.pujaTypeId === "") return { ok: false, problem: "puja" };
  const pricePaise = parseRupeesToPaise(d.price);
  if (pricePaise === null) return { ok: false, problem: "price" };
  if (!/^\d{1,5}$/.test(d.capacity) || Number(d.capacity) < 1)
    return { ok: false, problem: "capacity" };
  if (d.modes.length === 0) return { ok: false, problem: "modes" };
  return {
    ok: true,
    fields: {
      pujaTypeId: d.pujaTypeId,
      pricePaise,
      capacity: Number(d.capacity),
      viewingModes: VIEWING_MODES.filter((m) => d.modes.includes(m)),
      description: d.description.trim() || null,
      descriptionHi: d.descriptionHi.trim() || null,
      isActive: d.isActive,
    },
  };
}

function PujaForm({
  initial,
  editing,
  catalog,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: PujaDraft;
  editing: boolean;
  catalog: CatalogApi;
  submitLabel: string;
  onSubmit: (fields: AdminTemplePujaFields) => Promise<void>;
  onCancel: () => void;
}) {
  const t = useTranslations("adminTemples.pujas.form");
  const tm = useTranslations("temples.modes");
  const describe = useIdentityErrorMessage();
  const [d, setD] = useState(initial);
  const [types, setTypes] = useState<{ id: string; name: string }[]>([]);
  const [typesError, setTypesError] = useState(false);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const parsed = pujaDraftToFields(d);
  const problem = shown && !parsed.ok ? parsed.problem : null;
  const set = (patch: Partial<PujaDraft>) => setD((p) => ({ ...p, ...patch }));

  useEffect(() => {
    let cancelled = false;
    catalog.pujas.list({ status: "published", limit: 100 }).then(
      (page) =>
        !cancelled && setTypes(page.items.map((p) => ({ id: p.id, name: p.nameEn }))),
      () => !cancelled && setTypesError(true),
    );
    return () => {
      cancelled = true;
    };
  }, [catalog]);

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
    <form onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
      <Field
        label={t("puja")}
        hint={typesError ? t("typesError") : undefined}
        error={problem === "puja" ? t("problem.puja") : undefined}
        required
      >
        {(p) => (
          <Select
            {...p}
            value={d.pujaTypeId}
            disabled={editing}
            onChange={(e) => set({ pujaTypeId: e.target.value })}
          >
            <option value="">{t("choose")}</option>
            {editing && d.pujaTypeId && !types.some((x) => x.id === d.pujaTypeId) ? (
              <option value={d.pujaTypeId}>{d.pujaTypeId}</option>
            ) : null}
            {types.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field
        label={t("price")}
        error={problem === "price" ? t("problem.price") : undefined}
        required
      >
        {(p) => (
          <Input
            {...p}
            inputMode="decimal"
            value={d.price}
            onChange={(e) => set({ price: e.target.value })}
          />
        )}
      </Field>
      <Field
        label={t("capacity")}
        error={problem === "capacity" ? t("problem.capacity") : undefined}
        required
      >
        {(p) => (
          <Input
            {...p}
            inputMode="numeric"
            value={d.capacity}
            onChange={(e) => set({ capacity: e.target.value })}
          />
        )}
      </Field>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 type-label text-ctx-heading">{t("modes")}</legend>
        {VIEWING_MODES.map((m) => (
          <label
            key={m}
            className="flex min-h-11 items-center gap-3 type-body text-ctx-heading"
          >
            <input
              type="checkbox"
              checked={d.modes.includes(m)}
              onChange={(e) =>
                set({
                  modes: e.target.checked
                    ? [...d.modes, m]
                    : d.modes.filter((x) => x !== m),
                })
              }
              className="size-5 accent-gold"
            />
            {tm(m)}
          </label>
        ))}
        {problem === "modes" ? (
          <p role="alert" className="type-body-sm text-ctx-error">
            {t("problem.modes")}
          </p>
        ) : null}
      </fieldset>
      <Field label={t("description")} className="sm:col-span-2">
        {(p) => (
          <Textarea
            {...p}
            value={d.description}
            maxLength={1000}
            onChange={(e) => set({ description: e.target.value })}
          />
        )}
      </Field>
      <Field label={t("descriptionHi")} className="sm:col-span-2">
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
      <label className="flex min-h-11 items-center gap-3 type-body text-ctx-heading sm:col-span-2">
        <input
          type="checkbox"
          checked={d.isActive}
          onChange={(e) => set({ isActive: e.target.checked })}
          className="size-5 accent-gold"
        />
        {t("active")}
      </label>
      <div className="flex flex-col gap-3 sm:col-span-2">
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
          <Button type="button" variant="secondary-light" onClick={onCancel}>
            {t("cancel")}
          </Button>
        </div>
      </div>
    </form>
  );
}

/** /admin/temples/<id>/pujas: the temple's pujas and, under each, its dated slots incl. the stream link (`temples.manage`). */
export function TemplePujasAdmin({
  id,
  api = defaultApi,
  catalog = adminCatalogApi,
}: {
  id: string;
  api?: Api;
  catalog?: CatalogApi;
}) {
  const t = useTranslations("adminTemples.pujas");
  const tm = useTranslations("temples.modes");
  const describe = useIdentityErrorMessage();
  const load = useCallback(() => api.pujas.list(id), [api, id]);
  const { state, reload, refresh } = useResource(load);
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [slotsFor, setSlotsFor] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const toDraft = (p: AdminTemplePuja): PujaDraft => ({
    pujaTypeId: p.pujaTypeId,
    price: paiseToRupeesText(p.pricePaise),
    capacity: String(p.capacity),
    modes: p.viewingModes,
    description: p.description ?? "",
    descriptionHi: p.descriptionHi ?? "",
    isActive: p.isActive,
  });

  async function remove(p: AdminTemplePuja) {
    setError(null);
    try {
      await api.pujas.remove(id, p.id);
      await refresh();
      setNotice(t("deleted", { name: p.name }));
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
            <Card data-testid="puja-new">
              <PujaForm
                initial={blankPuja}
                editing={false}
                catalog={catalog}
                submitLabel={t("create")}
                onCancel={() => setEditing(null)}
                onSubmit={async (fields) => {
                  await api.pujas.create(id, fields);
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
            <Card variant="cream" data-testid="pujas-admin-empty">
              <p className="type-body text-ctx-body">{t("empty")}</p>
            </Card>
          ) : null}
          {state.status === "ready" ? (
            <ul className="flex max-w-3xl flex-col gap-4">
              {state.data.items.map((p) => (
                <li key={p.id}>
                  <Card className="flex flex-col gap-3" data-testid={`puja-${p.id}`}>
                    {editing === p.id ? (
                      <PujaForm
                        initial={toDraft(p)}
                        editing
                        catalog={catalog}
                        submitLabel={t("save")}
                        onCancel={() => setEditing(null)}
                        onSubmit={async (fields) => {
                          await api.pujas.update(id, p.id, fields);
                          await refresh();
                          setEditing(null);
                          setNotice(t("saved"));
                        }}
                      />
                    ) : (
                      <>
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <h3 className="type-h3 [overflow-wrap:anywhere] text-ctx-heading">
                            {p.name}
                          </h3>
                          <Badge variant={p.isActive ? "success" : "neutral"}>
                            {p.isActive ? t("on") : t("off")}
                          </Badge>
                        </div>
                        <p className="type-body text-ctx-body">
                          {formatMoney(p.pricePaise)} ·{" "}
                          {p.viewingModes.map((m) => tm(m)).join(", ")} ·{" "}
                          {t("capacity", { count: p.capacity })}
                        </p>
                        <div className="flex flex-col gap-2 sm:flex-row">
                          <Button
                            variant="secondary-light"
                            size="sm"
                            onClick={() => setEditing(p.id)}
                          >
                            {t("edit")}
                          </Button>
                          <Button
                            variant="secondary-light"
                            size="sm"
                            aria-expanded={slotsFor === p.id}
                            onClick={() => setSlotsFor(slotsFor === p.id ? null : p.id)}
                          >
                            {slotsFor === p.id ? t("hideSlots") : t("showSlots")}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => void remove(p)}
                          >
                            {t("delete")}
                          </Button>
                        </div>
                        {slotsFor === p.id ? (
                          <SlotsPanel pujaId={p.id} api={api} />
                        ) : null}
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
