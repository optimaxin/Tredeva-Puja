"use client";

import { PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useState, type FormEvent } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useResource } from "@/components/account/use-resource";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/field";
import {
  adminBookingsApi,
  DEFAULT_MATCH_VALUE,
  type CityBand,
  type CityBandCreate,
  type CityBandMatch,
  type CityBandPatch,
  type FestivalSurge,
  type FestivalSurgeCreate,
  type FestivalSurgePatch,
  type ShubhMuhurat,
  type ShubhMuhuratCreate,
  type ShubhMuhuratPatch,
} from "@/lib/api/admin-bookings";
import { catalogLookupApi } from "@/lib/api/catalog-lookup";
import {
  isoToIst,
  istToIso,
  percentToBps,
  windowProblem,
} from "@/lib/admin/muhurat-form";
import { bpsToFactorText, factorTextToBps } from "@/lib/admin/config-form";

interface RowProps<T> {
  items: T[];
  onEdit: (item: T) => void;
  onDelete: (item: T) => void;
  busyId: string | null;
}

/** Shared list + form shell for the two small tables. */
function useTable<T extends { id: string }, C, P>(api: {
  list: () => Promise<T[]>;
  create: (f: C) => Promise<T>;
  update: (id: string, f: P) => Promise<T>;
  remove: (id: string) => Promise<void>;
}) {
  const describe = useIdentityErrorMessage();
  const load = useCallback(() => api.list(), [api]);
  const { state, reload, refresh } = useResource<T[]>(load);
  const [editing, setEditing] = useState<T | "new" | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** A new row sends the create body, an existing one the patch body (they differ on the backend). */
  async function save(body: C | P) {
    if (editing && editing !== "new") await api.update(editing.id, body as P);
    else await api.create(body as C);
    await refresh().catch(() => undefined);
    setEditing(null);
  }
  async function remove(item: T) {
    setBusyId(item.id);
    setError(null);
    try {
      await api.remove(item.id);
      await refresh().catch(() => undefined);
    } catch (e) {
      setError(describe(e));
    } finally {
      setBusyId(null);
    }
  }
  return { state, reload, editing, setEditing, busyId, error, save, remove };
}

function FormActions({ busy, onCancel }: { busy: boolean; onCancel: () => void }) {
  const t = useTranslations("admin.pricing.table");
  return (
    <div className="flex gap-3">
      <Button
        type="submit"
        variant="primary-light"
        loading={busy}
        loadingLabel={t("saving")}
      >
        {t("save")}
      </Button>
      <Button type="button" variant="secondary-light" onClick={onCancel} disabled={busy}>
        {t("cancel")}
      </Button>
    </div>
  );
}

function useSubmit(onSave: () => Promise<void>) {
  const describe = useIdentityErrorMessage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSave();
    } catch (err) {
      setError(describe(err));
      setBusy(false);
    }
  };
  return { busy, error, submit };
}

/** True when a band match text would be rejected by the backend (pincode 2-6 digits, city 2-80 characters). */
export function matchValueProblem(type: CityBandMatch, value: string): boolean {
  const v = value.trim();
  if (type === "default") return false;
  if (type === "pincode_prefix") return !/^[0-9]{2,6}$/.test(v);
  return v.length < 2 || v.length > 80;
}

function CityBandForm({
  existing,
  onSave,
  onCancel,
}: {
  existing: CityBand | null;
  onSave: (f: CityBandCreate | CityBandPatch) => Promise<void>;
  onCancel: () => void;
}) {
  const t = useTranslations("admin.pricing.cityBands");
  const [f, setF] = useState({
    matchType: existing?.matchType ?? ("pincode_prefix" as CityBandMatch),
    matchValue: existing?.matchValue ?? "",
    band: existing?.band ?? ("A" as CityBand["band"]),
    factor: bpsToFactorText(existing?.multiplierBps ?? 10000),
    active: existing?.active ?? true,
  });
  const bps = factorTextToBps(f.factor);
  const isDefault = f.matchType === "default";
  const badMatch = !existing && matchValueProblem(f.matchType, f.matchValue);
  const { busy, error, submit } = useSubmit(async () => {
    if (bps === null || badMatch) throw new Error("invalid");
    await onSave(
      existing
        ? { band: f.band, multiplierBps: bps, active: f.active }
        : {
            matchType: f.matchType,
            matchValue: isDefault ? DEFAULT_MATCH_VALUE : f.matchValue.trim(),
            band: f.band,
            multiplierBps: bps,
          },
    );
  });
  return (
    <Card
      as="form"
      onSubmit={submit}
      className="flex flex-col gap-4"
      aria-label={t("form")}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("matchType")} hint={existing ? t("matchLocked") : undefined}>
          {(p) => (
            <Select
              {...p}
              value={f.matchType}
              disabled={existing !== null}
              onChange={(e) => {
                const matchType = e.target.value as CityBandMatch;
                setF({
                  ...f,
                  matchType,
                  matchValue: matchType === "default" ? DEFAULT_MATCH_VALUE : "",
                });
              }}
            >
              <option value="pincode_prefix">{t("types.pincode_prefix")}</option>
              <option value="city">{t("types.city")}</option>
              <option value="default">{t("types.default")}</option>
            </Select>
          )}
        </Field>
        <Field
          label={t("matchValue")}
          hint={
            isDefault
              ? t("defaultHint")
              : t(f.matchType === "city" ? "matchHint.city" : "matchHint.pincode_prefix")
          }
          error={badMatch && f.matchValue !== "" ? t("matchError") : undefined}
          required={!isDefault}
        >
          {(p) => (
            <Input
              {...p}
              value={isDefault ? DEFAULT_MATCH_VALUE : f.matchValue}
              disabled={isDefault || existing !== null}
              onChange={(e) => setF({ ...f, matchValue: e.target.value })}
            />
          )}
        </Field>
        <Field label={t("band")}>
          {(p) => (
            <Select
              {...p}
              value={f.band}
              onChange={(e) => setF({ ...f, band: e.target.value as CityBand["band"] })}
            >
              {(["A", "B", "C"] as const).map((b) => (
                <option key={b}>{b}</option>
              ))}
            </Select>
          )}
        </Field>
        <Field
          label={t("multiplier")}
          hint={t("multiplierHint")}
          error={bps === null ? t("multiplierError") : undefined}
        >
          {(p) => (
            <Input
              {...p}
              inputMode="decimal"
              value={f.factor}
              onChange={(e) => setF({ ...f, factor: e.target.value })}
            />
          )}
        </Field>
      </div>
      {existing ? (
        <label className="flex min-h-11 items-center gap-3 type-body text-ctx-heading">
          <input
            type="checkbox"
            checked={f.active}
            onChange={(e) => setF({ ...f, active: e.target.checked })}
            className="size-5 accent-gold"
          />
          {t("active")}
        </label>
      ) : null}
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      <FormActions busy={busy} onCancel={onCancel} />
    </Card>
  );
}

function Rows<T extends { id: string }>({
  items,
  onEdit,
  onDelete,
  busyId,
  title,
  detail,
  badge,
}: RowProps<T> & {
  title: (i: T) => string;
  detail: (i: T) => string;
  badge: (i: T) => boolean;
}) {
  const t = useTranslations("admin.pricing.table");
  return (
    <ul className="flex flex-col gap-3">
      {items.map((item) => (
        <li key={item.id}>
          <Card className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="type-label [overflow-wrap:anywhere] text-ctx-heading">
                {title(item)}
              </p>
              <p className="type-body-sm text-ctx-muted">{detail(item)}</p>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant={badge(item) ? "success" : "neutral"}>
                {badge(item) ? t("active") : t("inactive")}
              </Badge>
              <Button size="sm" variant="secondary-light" onClick={() => onEdit(item)}>
                {t("edit")}
              </Button>
              <Button
                size="sm"
                variant="secondary-light"
                onClick={() => onDelete(item)}
                loading={busyId === item.id}
                loadingLabel={t("deleting")}
              >
                {t("delete")}
              </Button>
            </div>
          </Card>
        </li>
      ))}
    </ul>
  );
}

/** City bands: pincode prefix or city -> band A/B/C with a price multiplier (never below x1). */
export function CityBandsPanel() {
  const t = useTranslations("admin.pricing.cityBands");
  const tt = useTranslations("admin.pricing.table");
  const describe = useIdentityErrorMessage();
  const table = useTable<CityBand, CityBandCreate, CityBandPatch>(
    adminBookingsApi.pricing.cityBands,
  );
  const { state, editing } = table;

  return (
    <div className="flex flex-col gap-4">
      <p className="type-body text-ctx-body">{t("lead")}</p>
      {table.error ? <ErrorNotice>{table.error}</ErrorNotice> : null}
      {state.status === "loading" ? (
        <ListSkeleton rows={2} label={tt("loading")} />
      ) : null}
      {state.status === "error" ? (
        <ErrorNotice onRetry={table.reload} retryLabel={tt("retry")}>
          {describe(state.error)}
        </ErrorNotice>
      ) : null}
      {editing ? (
        <CityBandForm
          key={editing === "new" ? "new" : editing.id}
          existing={editing === "new" ? null : editing}
          onSave={table.save}
          onCancel={() => table.setEditing(null)}
        />
      ) : (
        <Button
          variant="secondary-light"
          className="self-start"
          onClick={() => table.setEditing("new")}
        >
          <PlusIcon aria-hidden="true" className="size-5" />
          {t("add")}
        </Button>
      )}
      {state.status === "ready" && state.data.length === 0 ? (
        <p className="type-body text-ctx-muted">{t("empty")}</p>
      ) : null}
      {state.status === "ready" ? (
        <Rows
          items={state.data}
          busyId={table.busyId}
          onEdit={table.setEditing}
          onDelete={table.remove}
          title={(b) =>
            b.matchType === "default"
              ? t("types.default")
              : `${t(`types.${b.matchType}`)}: ${b.matchValue}`
          }
          detail={(b) =>
            t("detail", { band: b.band, factor: bpsToFactorText(b.multiplierBps) })
          }
          badge={(b) => b.active}
        />
      ) : null}
    </div>
  );
}

type SurgeScope = "all" | "puja" | "category";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const scopeOf = (s: FestivalSurge | null): SurgeScope =>
  s?.pujaTypeId ? "puja" : s?.categoryId ? "category" : "all";

/** The two id fields of a surge for a scope: puja or category, never both. */
export function scopeIds(
  scope: SurgeScope,
  id: string,
): Pick<FestivalSurgeCreate, "pujaTypeId" | "categoryId"> {
  const value = id.trim();
  return {
    pujaTypeId: scope === "puja" ? value : null,
    categoryId: scope === "category" ? value : null,
  };
}

function SurgeForm({
  existing,
  onSave,
  onCancel,
}: {
  existing: FestivalSurge | null;
  onSave: (f: FestivalSurgeCreate | FestivalSurgePatch) => Promise<void>;
  onCancel: () => void;
}) {
  const t = useTranslations("admin.pricing.festivalSurges");
  const [f, setF] = useState({
    name: existing?.name ?? "",
    startsOn: existing?.startsOn ?? "",
    endsOn: existing?.endsOn ?? "",
    factor: bpsToFactorText(existing?.multiplierBps ?? 10000),
    scope: scopeOf(existing),
    scopeId: existing?.pujaTypeId ?? existing?.categoryId ?? "",
    active: existing?.active ?? true,
  });
  const bps = factorTextToBps(f.factor);
  const datesOk = f.startsOn !== "" && f.endsOn !== "" && f.startsOn <= f.endsOn;
  const scopeOk = f.scope === "all" || UUID.test(f.scopeId.trim());
  const { busy, error, submit } = useSubmit(async () => {
    if (bps === null || !datesOk || !scopeOk || f.name.trim() === "")
      throw new Error("invalid");
    const body = {
      name: f.name.trim(),
      startsOn: f.startsOn,
      endsOn: f.endsOn,
      multiplierBps: bps,
      ...scopeIds(f.scope, f.scopeId),
    };
    await onSave(existing ? { ...body, active: f.active } : body);
  });
  return (
    <Card
      as="form"
      onSubmit={submit}
      className="flex flex-col gap-4"
      aria-label={t("form")}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("name")} required>
          {(p) => (
            <Input
              {...p}
              value={f.name}
              onChange={(e) => setF({ ...f, name: e.target.value })}
            />
          )}
        </Field>
        <Field
          label={t("multiplier")}
          hint={t("multiplierHint")}
          error={bps === null ? t("multiplierError") : undefined}
        >
          {(p) => (
            <Input
              {...p}
              inputMode="decimal"
              value={f.factor}
              onChange={(e) => setF({ ...f, factor: e.target.value })}
            />
          )}
        </Field>
        <Field label={t("startsOn")} required>
          {(p) => (
            <Input
              {...p}
              type="date"
              value={f.startsOn}
              onChange={(e) => setF({ ...f, startsOn: e.target.value })}
            />
          )}
        </Field>
        <Field
          label={t("endsOn")}
          required
          error={f.startsOn && f.endsOn && !datesOk ? t("datesError") : undefined}
        >
          {(p) => (
            <Input
              {...p}
              type="date"
              value={f.endsOn}
              onChange={(e) => setF({ ...f, endsOn: e.target.value })}
            />
          )}
        </Field>
        <Field label={t("scope")} hint={t("scopeHint")}>
          {(p) => (
            <Select
              {...p}
              value={f.scope}
              onChange={(e) =>
                setF({ ...f, scope: e.target.value as SurgeScope, scopeId: "" })
              }
            >
              <option value="all">{t("scopes.all")}</option>
              <option value="puja">{t("scopes.puja")}</option>
              <option value="category">{t("scopes.category")}</option>
            </Select>
          )}
        </Field>
        {f.scope !== "all" ? (
          <Field
            label={t(f.scope === "puja" ? "pujaTypeId" : "categoryId")}
            required
            error={f.scopeId !== "" && !scopeOk ? t("scopeIdError") : undefined}
          >
            {(p) => (
              <Input
                {...p}
                value={f.scopeId}
                onChange={(e) => setF({ ...f, scopeId: e.target.value })}
              />
            )}
          </Field>
        ) : null}
      </div>
      {existing ? (
        <label className="flex min-h-11 items-center gap-3 type-body text-ctx-heading">
          <input
            type="checkbox"
            checked={f.active}
            onChange={(e) => setF({ ...f, active: e.target.checked })}
            className="size-5 accent-gold"
          />
          {t("active")}
        </label>
      ) : null}
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      <FormActions busy={busy} onCancel={onCancel} />
    </Card>
  );
}

/** Festival surges: the admin-configured calendar. Only the single highest surge applies. */
export function FestivalSurgesPanel() {
  const t = useTranslations("admin.pricing.festivalSurges");
  const tt = useTranslations("admin.pricing.table");
  const describe = useIdentityErrorMessage();
  const table = useTable<FestivalSurge, FestivalSurgeCreate, FestivalSurgePatch>(
    adminBookingsApi.pricing.festivalSurges,
  );
  const { state, editing } = table;

  return (
    <div className="flex flex-col gap-4">
      <p className="type-body text-ctx-body">{t("lead")}</p>
      {table.error ? <ErrorNotice>{table.error}</ErrorNotice> : null}
      {state.status === "loading" ? (
        <ListSkeleton rows={2} label={tt("loading")} />
      ) : null}
      {state.status === "error" ? (
        <ErrorNotice onRetry={table.reload} retryLabel={tt("retry")}>
          {describe(state.error)}
        </ErrorNotice>
      ) : null}
      {editing ? (
        <SurgeForm
          key={editing === "new" ? "new" : editing.id}
          existing={editing === "new" ? null : editing}
          onSave={table.save}
          onCancel={() => table.setEditing(null)}
        />
      ) : (
        <Button
          variant="secondary-light"
          className="self-start"
          onClick={() => table.setEditing("new")}
        >
          <PlusIcon aria-hidden="true" className="size-5" />
          {t("add")}
        </Button>
      )}
      {state.status === "ready" && state.data.length === 0 ? (
        <p className="type-body text-ctx-muted">{t("empty")}</p>
      ) : null}
      {state.status === "ready" ? (
        <Rows
          items={state.data}
          busyId={table.busyId}
          onEdit={table.setEditing}
          onDelete={table.remove}
          title={(s) => s.name}
          detail={(s) =>
            t("detail", {
              from: s.startsOn,
              to: s.endsOn,
              factor: bpsToFactorText(s.multiplierBps),
            })
          }
          badge={(s) => s.active}
        />
      ) : null}
    </div>
  );
}

function MuhuratForm({
  existing,
  pujas,
  onSave,
  onCancel,
}: {
  existing: ShubhMuhurat | null;
  pujas: { id: string; name: string }[];
  onSave: (f: ShubhMuhuratCreate | ShubhMuhuratPatch) => Promise<void>;
  onCancel: () => void;
}) {
  const t = useTranslations("admin.pricing.shubhMuhurats");
  const start = existing ? isoToIst(existing.startsAt) : { date: "", time: "" };
  const end = existing ? isoToIst(existing.endsAt) : { date: "", time: "" };
  const [f, setF] = useState({
    pujaTypeId: existing?.pujaTypeId ?? "",
    nameEn: existing?.nameEn ?? "",
    nameHi: existing?.nameHi ?? "",
    date: start.date,
    from: start.time,
    to: end.time,
    percent: String((existing?.premiumBps ?? 600) / 100),
    active: existing?.active ?? true,
  });
  const startsAt = istToIso(f.date, f.from);
  const endsAt = istToIso(f.date, f.to);
  const bps = percentToBps(f.percent);
  const badWindow = windowProblem(startsAt, endsAt);
  const { busy, error, submit } = useSubmit(async () => {
    if (
      !startsAt ||
      !endsAt ||
      badWindow ||
      bps === null ||
      f.nameEn.trim() === "" ||
      (!existing && f.pujaTypeId === "")
    )
      throw new Error("invalid");
    const body = {
      nameEn: f.nameEn.trim(),
      nameHi: f.nameHi.trim() === "" ? null : f.nameHi.trim(),
      startsAt,
      endsAt,
      premiumBps: bps,
    };
    await onSave(
      existing ? { ...body, active: f.active } : { ...body, pujaTypeId: f.pujaTypeId },
    );
  });
  return (
    <Card
      as="form"
      onSubmit={submit}
      className="flex flex-col gap-4"
      aria-label={t("form")}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("puja")} required>
          {(p) => (
            <Select
              {...p}
              value={f.pujaTypeId}
              disabled={existing !== null}
              onChange={(e) => setF({ ...f, pujaTypeId: e.target.value })}
            >
              <option value="">{t("pujaPlaceholder")}</option>
              {pujas.map((pj) => (
                <option key={pj.id} value={pj.id}>
                  {pj.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t("nameEn")} hint={t("nameHint")} required>
          {(p) => (
            <Input
              {...p}
              value={f.nameEn}
              onChange={(e) => setF({ ...f, nameEn: e.target.value })}
            />
          )}
        </Field>
        <Field label={t("nameHi")}>
          {(p) => (
            <Input
              {...p}
              lang="hi"
              value={f.nameHi}
              onChange={(e) => setF({ ...f, nameHi: e.target.value })}
            />
          )}
        </Field>
        <Field label={t("date")} hint={t("istHint")} required>
          {(p) => (
            <Input
              {...p}
              type="date"
              value={f.date}
              onChange={(e) => setF({ ...f, date: e.target.value })}
            />
          )}
        </Field>
        <Field label={t("from")} required>
          {(p) => (
            <Input
              {...p}
              type="time"
              value={f.from}
              onChange={(e) => setF({ ...f, from: e.target.value })}
            />
          )}
        </Field>
        <Field
          label={t("to")}
          required
          error={f.from && f.to && badWindow ? t("windowError") : undefined}
        >
          {(p) => (
            <Input
              {...p}
              type="time"
              value={f.to}
              onChange={(e) => setF({ ...f, to: e.target.value })}
            />
          )}
        </Field>
        <Field
          label={t("percent")}
          hint={t("percentHint")}
          error={bps === null ? t("percentError") : undefined}
        >
          {(p) => (
            <Input
              {...p}
              inputMode="decimal"
              value={f.percent}
              onChange={(e) => setF({ ...f, percent: e.target.value })}
            />
          )}
        </Field>
      </div>
      {existing ? (
        <label className="flex min-h-11 items-center gap-3 type-body text-ctx-heading">
          <input
            type="checkbox"
            checked={f.active}
            onChange={(e) => setF({ ...f, active: e.target.checked })}
            className="size-5 accent-gold"
          />
          {t("active")}
        </label>
      ) : null}
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      <FormActions busy={busy} onCancel={onCancel} />
    </Card>
  );
}

const loadPujaOptions = async () =>
  (await catalogLookupApi.pujas()).map((p) => ({ id: p.id, name: p.nameEn }));

/**
 * Shubh Muhurat: an auspicious window for one puja. Booking slots that start inside it are highlighted for the customer
 * and priced higher (default +6 %, high demand). Staff with `pricing.manage` can manage it like the other tables.
 */
export function ShubhMuhuratPanel() {
  const t = useTranslations("admin.pricing.shubhMuhurats");
  const tt = useTranslations("admin.pricing.table");
  const describe = useIdentityErrorMessage();
  const table = useTable<ShubhMuhurat, ShubhMuhuratCreate, ShubhMuhuratPatch>(
    adminBookingsApi.pricing.shubhMuhurats,
  );
  const pujaState = useResource<{ id: string; name: string }[]>(loadPujaOptions).state;
  const pujas = pujaState.status === "ready" ? pujaState.data : [];
  const nameOf = (id: string) => pujas.find((p) => p.id === id)?.name ?? id;
  const { state, editing } = table;

  return (
    <div className="flex flex-col gap-4">
      <p className="type-body text-ctx-body">{t("lead")}</p>
      {table.error ? <ErrorNotice>{table.error}</ErrorNotice> : null}
      {state.status === "loading" ? (
        <ListSkeleton rows={2} label={tt("loading")} />
      ) : null}
      {state.status === "error" ? (
        <ErrorNotice onRetry={table.reload} retryLabel={tt("retry")}>
          {describe(state.error)}
        </ErrorNotice>
      ) : null}
      {editing ? (
        <MuhuratForm
          key={editing === "new" ? "new" : editing.id}
          existing={editing === "new" ? null : editing}
          pujas={pujas}
          onSave={table.save}
          onCancel={() => table.setEditing(null)}
        />
      ) : (
        <Button
          variant="secondary-light"
          className="self-start"
          onClick={() => table.setEditing("new")}
        >
          <PlusIcon aria-hidden="true" className="size-5" />
          {t("add")}
        </Button>
      )}
      {state.status === "ready" && state.data.length === 0 ? (
        <p className="type-body text-ctx-muted">{t("empty")}</p>
      ) : null}
      {state.status === "ready" ? (
        <Rows
          items={state.data}
          busyId={table.busyId}
          onEdit={table.setEditing}
          onDelete={table.remove}
          title={(m) => `${m.nameEn} · ${nameOf(m.pujaTypeId)}`}
          detail={(m) => {
            const a = isoToIst(m.startsAt);
            const b = isoToIst(m.endsAt);
            return t("detail", {
              date: a.date,
              from: a.time,
              to: b.time,
              percent: String(m.premiumBps / 100),
            });
          }}
          badge={(m) => m.active}
        />
      ) : null}
    </div>
  );
}
