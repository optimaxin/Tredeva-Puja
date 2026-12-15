"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  ErrorNotice,
  SuccessNotice,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { labelOr, UUID_RE } from "@/components/phase9/labels";
import { ListFrame } from "@/components/phase9/list-frame";
import { usePagedList } from "@/components/phase9/use-paged-list";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/field";
import { INDIA_STATES } from "@/lib/india-states";
import {
  KIT_STATUSES,
  type AdminSamagriApi,
  type Kit,
  type KitItem,
  type KitStatus,
  type PickupPoint,
} from "@/lib/api/samagri";
import { formatMoney } from "@/lib/bookings/money";
import { paiseToRupeeText, parseIntIn, parseRupeesAllowZero } from "@/lib/phase9/forms";

// ------------------------------------------------------------------------------------ kits
interface ItemDraft {
  nameEn: string;
  nameHi: string;
  qty: string;
  unit: string;
}
const emptyItem = (): ItemDraft => ({ nameEn: "", nameHi: "", qty: "1", unit: "pc" });

function KitForm({
  kit,
  api,
  onSaved,
  onCancel,
}: {
  kit: Kit | null;
  api: Pick<AdminSamagriApi, "createKit" | "updateKit">;
  onSaved: () => void;
  onCancel?: () => void;
}) {
  const t = useTranslations("adminSamagri.kits.form");
  const describe = useIdentityErrorMessage();
  const [sku, setSku] = useState(kit?.sku ?? "");
  const [nameEn, setNameEn] = useState(kit?.nameEn ?? "");
  const [nameHi, setNameHi] = useState(kit?.nameHi ?? "");
  const [price, setPrice] = useState(
    kit?.pricePaise != null ? paiseToRupeeText(kit.pricePaise) : "",
  );
  const [items, setItems] = useState<ItemDraft[]>(
    kit ? kit.items.map((i) => ({ ...i, qty: String(i.qty) })) : [emptyItem()],
  );
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const pricePaise =
    price.trim() === "" ? null : parseRupeesAllowZero(price, 100_000_000);
  const priceOk = price.trim() === "" || pricePaise !== null;
  const parsedItems = items.map((i) => ({ ...i, q: parseIntIn(i.qty, 1, 1000) }));
  const itemsOk = parsedItems.every(
    (i) => i.nameEn.trim() && i.nameHi.trim() && i.unit.trim() && i.q !== null,
  );
  const ok =
    sku.trim() !== "" &&
    nameEn.trim() !== "" &&
    nameHi.trim() !== "" &&
    priceOk &&
    itemsOk;

  const setItem = (n: number, patch: Partial<ItemDraft>) =>
    setItems((cur) => cur.map((it, i) => (i === n ? { ...it, ...patch } : it)));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setShown(true);
    if (!ok) return;
    const body = {
      sku: sku.trim(),
      nameEn: nameEn.trim(),
      nameHi: nameHi.trim(),
      pricePaise,
      items: parsedItems.map<KitItem>((i) => ({
        nameEn: i.nameEn.trim(),
        nameHi: i.nameHi.trim(),
        qty: i.q as number,
        unit: i.unit.trim(),
      })),
    };
    setBusy(true);
    setError(null);
    try {
      if (kit) await api.updateKit(kit.id, body);
      else await api.createKit(body);
      setNotice(t("saved"));
      setShown(false);
      if (!kit) {
        setSku("");
        setNameEn("");
        setNameHi("");
        setPrice("");
        setItems([emptyItem()]);
      }
      onSaved();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      className="grid gap-4 sm:grid-cols-2"
      data-testid="kit-form"
    >
      <Field
        label={t("sku")}
        error={shown && !sku.trim() ? t("problem.required") : undefined}
        required
      >
        {(p) => (
          <Input
            {...p}
            maxLength={40}
            value={sku}
            onChange={(e) => setSku(e.target.value)}
          />
        )}
      </Field>
      <Field
        label={t("price")}
        hint={t("priceHint")}
        error={shown && !priceOk ? t("problem.price") : undefined}
      >
        {(p) => (
          <Input
            {...p}
            inputMode="decimal"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
          />
        )}
      </Field>
      <Field
        label={t("nameEn")}
        error={shown && !nameEn.trim() ? t("problem.required") : undefined}
        required
      >
        {(p) => (
          <Input
            {...p}
            maxLength={120}
            value={nameEn}
            onChange={(e) => setNameEn(e.target.value)}
          />
        )}
      </Field>
      <Field
        label={t("nameHi")}
        error={shown && !nameHi.trim() ? t("problem.required") : undefined}
        required
      >
        {(p) => (
          <Input
            {...p}
            maxLength={120}
            value={nameHi}
            onChange={(e) => setNameHi(e.target.value)}
          />
        )}
      </Field>
      <fieldset className="flex flex-col gap-3 sm:col-span-2">
        <legend className="mb-2 type-label text-ctx-heading">{t("items")}</legend>
        {items.map((it, n) => (
          <div
            key={n}
            className="grid gap-3 rounded-lg border border-ctx-line p-3 sm:grid-cols-4"
            role="group"
            aria-label={t("itemN", { n: n + 1 })}
          >
            <Field label={t("itemEn")}>
              {(p) => (
                <Input
                  {...p}
                  maxLength={120}
                  value={it.nameEn}
                  onChange={(e) => setItem(n, { nameEn: e.target.value })}
                />
              )}
            </Field>
            <Field label={t("itemHi")}>
              {(p) => (
                <Input
                  {...p}
                  maxLength={120}
                  value={it.nameHi}
                  onChange={(e) => setItem(n, { nameHi: e.target.value })}
                />
              )}
            </Field>
            <Field label={t("qty")}>
              {(p) => (
                <Input
                  {...p}
                  inputMode="numeric"
                  value={it.qty}
                  onChange={(e) => setItem(n, { qty: e.target.value })}
                />
              )}
            </Field>
            <Field label={t("unit")}>
              {(p) => (
                <Input
                  {...p}
                  maxLength={24}
                  value={it.unit}
                  onChange={(e) => setItem(n, { unit: e.target.value })}
                />
              )}
            </Field>
            <div className="sm:col-span-4">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setItems((cur) => cur.filter((_, i) => i !== n))}
              >
                {t("removeItem", { n: n + 1 })}
              </Button>
            </div>
          </div>
        ))}
        {shown && !itemsOk ? (
          <p role="alert" className="type-body-sm text-ctx-error">
            {t("problem.items")}
          </p>
        ) : null}
        <div>
          <Button
            type="button"
            variant="secondary-light"
            size="sm"
            onClick={() => setItems((cur) => [...cur, emptyItem()])}
          >
            {t("addItem")}
          </Button>
        </div>
      </fieldset>
      {error ? (
        <div className="sm:col-span-2">
          <ErrorNotice>{describe(error)}</ErrorNotice>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-3 sm:col-span-2">
        <Button
          type="submit"
          variant="primary-light"
          size="sm"
          loading={busy}
          loadingLabel={t("saving")}
        >
          {kit ? t("save") : t("create")}
        </Button>
        {onCancel ? (
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            {t("cancel")}
          </Button>
        ) : null}
      </div>
      <div className="sm:col-span-2">
        <SuccessNotice message={notice} />
      </div>
    </form>
  );
}

const KIT_TONE: Record<KitStatus, "warning" | "success" | "neutral"> = {
  draft: "warning",
  active: "success",
  retired: "neutral",
};

function LinkPuja({ kit, api }: { kit: Kit; api: Pick<AdminSamagriApi, "linkPuja"> }) {
  const t = useTranslations("adminSamagri.kits.link");
  const describe = useIdentityErrorMessage();
  const [pujaId, setPujaId] = useState("");
  const [shown, setShown] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const ok = UUID_RE.test(pujaId.trim());
  async function run(kitId: string | null) {
    setShown(true);
    if (!ok) return;
    setError(null);
    try {
      await api.linkPuja(pujaId.trim(), kitId);
      setNotice(kitId ? t("linked") : t("cleared"));
    } catch (e) {
      setError(e);
    }
  }
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-ctx-line p-4">
      <Field
        label={t("puja")}
        hint={t("hint")}
        error={shown && !ok ? t("problem") : undefined}
      >
        {(p) => (
          <Input {...p} value={pujaId} onChange={(e) => setPujaId(e.target.value)} />
        )}
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary-light" size="sm" onClick={() => void run(kit.id)}>
          {t("link")}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => void run(null)}>
          {t("clear")}
        </Button>
      </div>
      {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
      <SuccessNotice message={notice} />
    </div>
  );
}

function KitCard({
  kit,
  api,
  reload,
}: {
  kit: Kit;
  api: Pick<AdminSamagriApi, "updateKit" | "linkPuja" | "createKit">;
  reload: () => void;
}) {
  const t = useTranslations("adminSamagri.kits");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<unknown>(null);
  async function setStatus(status: KitStatus) {
    setError(null);
    try {
      await api.updateKit(kit.id, { status });
      reload();
    } catch (e) {
      setError(e);
    }
  }
  return (
    <Card className="flex flex-col gap-3" data-testid={`kit-${kit.id}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="type-label text-ctx-heading">
          {kit.sku} · {locale === "hi" ? kit.nameHi : kit.nameEn}
        </p>
        <Badge variant={KIT_TONE[kit.status] ?? "neutral"}>
          {labelOr(t, `status.${kit.status}`, kit.status)}
        </Badge>
      </div>
      <p className="type-body-sm text-ctx-body">
        {t("summary", { count: kit.items.length })}
        {kit.pricePaise !== null ? ` · ${formatMoney(kit.pricePaise)}` : ""}
      </p>
      {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary-light"
          size="sm"
          aria-expanded={editing}
          onClick={() => setEditing((v) => !v)}
        >
          {editing ? t("closeEdit") : t("edit")}
        </Button>
        {KIT_STATUSES.filter((s) => s !== kit.status).map((s) => (
          <Button key={s} variant="ghost" size="sm" onClick={() => void setStatus(s)}>
            {t(`setStatus.${s}`)}
          </Button>
        ))}
      </div>
      {editing ? (
        <>
          <KitForm
            kit={kit}
            api={api}
            onSaved={reload}
            onCancel={() => setEditing(false)}
          />
          <LinkPuja kit={kit} api={api} />
        </>
      ) : null}
    </Card>
  );
}

export function KitsTab({
  api,
}: {
  api: Pick<AdminSamagriApi, "kits" | "createKit" | "updateKit" | "linkPuja">;
}) {
  const t = useTranslations("adminSamagri.kits");
  const [status, setStatus] = useState<KitStatus | "">("");
  const list = usePagedList<Kit>(status, (cursor) =>
    api.kits({ status: status || undefined, cursor }),
  );
  return (
    <div className="flex flex-col gap-6">
      <Card className="flex flex-col gap-3">
        <h2 className="type-h3 text-ctx-heading">{t("newTitle")}</h2>
        <p className="type-body-sm text-ctx-body">{t("newBody")}</p>
        <KitForm kit={null} api={api} onSaved={list.reload} />
      </Card>
      <Field label={t("filter")} className="max-w-xs">
        {(p) => (
          <Select
            {...p}
            value={status}
            onChange={(e) => setStatus(e.target.value as KitStatus | "")}
          >
            <option value="">{t("any")}</option>
            {KIT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`status.${s}`)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <ListFrame
        state={list.state}
        retry={list.retry}
        more={list.more}
        moreBusy={list.moreBusy}
        moreError={list.moreError}
        empty={t("empty")}
        render={(items) => (
          <ul className="flex flex-col gap-3" data-testid="kits-list">
            {items.map((k) => (
              <li key={k.id}>
                <KitCard kit={k} api={api} reload={list.reload} />
              </li>
            ))}
          </ul>
        )}
      />
    </div>
  );
}

// ------------------------------------------------------------------------------------ pickup points
function PointForm({
  point,
  api,
  onSaved,
  onCancel,
}: {
  point: PickupPoint | null;
  api: Pick<AdminSamagriApi, "createPickupPoint" | "updatePickupPoint">;
  onSaved: () => void;
  onCancel?: () => void;
}) {
  const t = useTranslations("adminSamagri.points.form");
  const describe = useIdentityErrorMessage();
  const [name, setName] = useState(point?.name ?? "");
  const [city, setCity] = useState(point?.city ?? "");
  const [state, setState] = useState(point?.state ?? "");
  const [pincode, setPincode] = useState(point?.pincode ?? "");
  const [address, setAddress] = useState(point?.address ?? "");
  const [active, setActive] = useState(point?.active ?? true);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const pinOk = /^[1-9][0-9]{5}$/.test(pincode.trim());
  const ok = name.trim() && city.trim() && state && pinOk && address.trim();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setShown(true);
    if (!ok) return;
    const body = {
      name: name.trim(),
      city: city.trim(),
      state,
      pincode: pincode.trim(),
      address: address.trim(),
      active,
    };
    setBusy(true);
    setError(null);
    try {
      if (point) await api.updatePickupPoint(point.id, body);
      else await api.createPickupPoint(body);
      setShown(false);
      if (!point) {
        setName("");
        setCity("");
        setState("");
        setPincode("");
        setAddress("");
      }
      onSaved();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      onSubmit={submit}
      noValidate
      className="grid gap-4 sm:grid-cols-2"
      data-testid="point-form"
    >
      <Field
        label={t("name")}
        error={shown && !name.trim() ? t("problem.required") : undefined}
        required
      >
        {(p) => (
          <Input
            {...p}
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        )}
      </Field>
      <Field
        label={t("city")}
        error={shown && !city.trim() ? t("problem.required") : undefined}
        required
      >
        {(p) => (
          <Input
            {...p}
            maxLength={80}
            value={city}
            onChange={(e) => setCity(e.target.value)}
          />
        )}
      </Field>
      <Field
        label={t("state")}
        error={shown && !state ? t("problem.required") : undefined}
        required
      >
        {(p) => (
          <Select {...p} value={state} onChange={(e) => setState(e.target.value)}>
            <option value="">{t("chooseState")}</option>
            {INDIA_STATES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field
        label={t("pincode")}
        error={shown && !pinOk ? t("problem.pincode") : undefined}
        required
      >
        {(p) => (
          <Input
            {...p}
            inputMode="numeric"
            maxLength={6}
            value={pincode}
            onChange={(e) => setPincode(e.target.value)}
          />
        )}
      </Field>
      <Field
        label={t("address")}
        error={shown && !address.trim() ? t("problem.required") : undefined}
        required
        className="sm:col-span-2"
      >
        {(p) => (
          <Input
            {...p}
            maxLength={500}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
          />
        )}
      </Field>
      <label className="flex min-h-11 items-center gap-3 type-body text-ctx-body sm:col-span-2">
        <input
          type="checkbox"
          className="size-5"
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
        />
        {t("active")}
      </label>
      {error ? (
        <div className="sm:col-span-2">
          <ErrorNotice>{describe(error)}</ErrorNotice>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-3 sm:col-span-2">
        <Button
          type="submit"
          variant="primary-light"
          size="sm"
          loading={busy}
          loadingLabel={t("saving")}
        >
          {point ? t("save") : t("create")}
        </Button>
        {onCancel ? (
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            {t("cancel")}
          </Button>
        ) : null}
      </div>
    </form>
  );
}

export function PointsTab({
  api,
}: {
  api: Pick<AdminSamagriApi, "pickupPoints" | "createPickupPoint" | "updatePickupPoint">;
}) {
  const t = useTranslations("adminSamagri.points");
  const list = usePagedList<PickupPoint>("points", (cursor) =>
    api.pickupPoints({ cursor }),
  );
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-6">
      <Card className="flex flex-col gap-3">
        <h2 className="type-h3 text-ctx-heading">{t("newTitle")}</h2>
        <PointForm point={null} api={api} onSaved={list.reload} />
      </Card>
      <ListFrame
        state={list.state}
        retry={list.retry}
        more={list.more}
        moreBusy={list.moreBusy}
        moreError={list.moreError}
        empty={t("empty")}
        render={(items) => (
          <ul className="flex flex-col gap-3" data-testid="points-list">
            {items.map((p) => (
              <li key={p.id}>
                <Card className="flex flex-col gap-3" data-testid={`point-${p.id}`}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="type-label text-ctx-heading">
                      {p.name} · {p.city}
                    </p>
                    <Badge variant={p.active ? "success" : "neutral"}>
                      {p.active ? t("active") : t("inactive")}
                    </Badge>
                  </div>
                  <p className="type-body-sm text-ctx-body">
                    {p.address}, {p.city}, {p.state} {p.pincode}
                  </p>
                  <div>
                    <Button
                      variant="secondary-light"
                      size="sm"
                      aria-expanded={editing === p.id}
                      onClick={() => setEditing(editing === p.id ? null : p.id)}
                    >
                      {t("edit")}
                    </Button>
                  </div>
                  {editing === p.id ? (
                    <PointForm
                      point={p}
                      api={api}
                      onSaved={() => {
                        setEditing(null);
                        list.reload();
                      }}
                      onCancel={() => setEditing(null)}
                    />
                  ) : null}
                </Card>
              </li>
            ))}
          </ul>
        )}
      />
    </div>
  );
}
