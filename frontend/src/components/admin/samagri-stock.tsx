"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  SuccessNotice,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useResource } from "@/components/account/use-resource";
import { labelOr } from "@/components/phase9/labels";
import { ListFrame } from "@/components/phase9/list-frame";
import { ReasonAction } from "@/components/phase9/reason-action";
import { QrCode } from "@/components/phase9/qr-code";
import { shortId } from "@/components/phase9/short-id";
import { usePagedList } from "@/components/phase9/use-paged-list";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import {
  UNIT_STATUSES,
  type AdminSamagriApi,
  type Kit,
  type KitUnit,
  type PickupPoint,
  type StockRow,
  type UnitStatus,
} from "@/lib/api/samagri";
import { formatDateTimeIst } from "@/lib/bookings/time";
import { parseIntIn } from "@/lib/phase9/forms";
import { printLabel } from "@/lib/samagri/label";

interface Options {
  kits: Kit[];
  points: PickupPoint[];
}

/** The kits and pickup points the stock and unit forms pick from (first page of each). */
function useOptions(api: Pick<AdminSamagriApi, "kits" | "pickupPoints">) {
  const load = useCallback(async (): Promise<Options> => {
    const [k, p] = await Promise.all([api.kits({}), api.pickupPoints({})]);
    return { kits: k.items, points: p.items };
  }, [api]);
  return useResource<Options>(load);
}

function KitPointSelects({
  options,
  kitId,
  pointId,
  onKit,
  onPoint,
  required,
  shown,
}: {
  options: Options;
  kitId: string;
  pointId: string;
  onKit: (v: string) => void;
  onPoint: (v: string) => void;
  required?: boolean;
  shown?: boolean;
}) {
  const t = useTranslations("adminSamagri.pick");
  const locale = useLocale();
  return (
    <>
      <Field
        label={t("kit")}
        required={required}
        error={shown && required && !kitId ? t("problem") : undefined}
      >
        {(p) => (
          <Select {...p} value={kitId} onChange={(e) => onKit(e.target.value)}>
            <option value="">{required ? t("choose") : t("any")}</option>
            {options.kits.map((k) => (
              <option key={k.id} value={k.id}>
                {k.sku} · {locale === "hi" ? k.nameHi : k.nameEn}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field
        label={t("point")}
        required={required}
        error={shown && required && !pointId ? t("problem") : undefined}
      >
        {(p) => (
          <Select {...p} value={pointId} onChange={(e) => onPoint(e.target.value)}>
            <option value="">{required ? t("choose") : t("any")}</option>
            {options.points.map((pt) => (
              <option key={pt.id} value={pt.id}>
                {pt.name} · {pt.city}
              </option>
            ))}
          </Select>
        )}
      </Field>
    </>
  );
}

function StockForm({
  options,
  api,
  onDone,
}: {
  options: Options;
  api: Pick<AdminSamagriApi, "receive" | "adjust">;
  onDone: () => void;
}) {
  const t = useTranslations("adminSamagri.stock.form");
  const describe = useIdentityErrorMessage();
  const [mode, setMode] = useState<"receive" | "adjust">("receive");
  const [kitId, setKitId] = useState("");
  const [pointId, setPointId] = useState("");
  const [qty, setQty] = useState("");
  const [note, setNote] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const n =
    mode === "receive" ? parseIntIn(qty, 1, 100_000) : parseIntIn(qty, -100_000, 100_000);
  const qtyOk = n !== null && (mode === "receive" || n !== 0);
  const noteOk = mode === "receive" || note.trim() !== "";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setShown(true);
    if (!kitId || !pointId || !qtyOk || !noteOk || n === null) return;
    setBusy(true);
    setError(null);
    try {
      const r =
        mode === "receive"
          ? await api.receive({
              kitId,
              pickupPointId: pointId,
              quantity: n,
              ...(note.trim() ? { note: note.trim() } : {}),
            })
          : await api.adjust({
              kitId,
              pickupPointId: pointId,
              delta: n,
              note: note.trim(),
            });
      setNotice(t("done", { count: r.onHand }));
      setQty("");
      setNote("");
      setShown(false);
      onDone();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="flex flex-col gap-3" data-testid="stock-form">
      <h2 className="type-h3 text-ctx-heading">{t("title")}</h2>
      <form onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
        <Field label={t("mode")}>
          {(p) => (
            <Select
              {...p}
              value={mode}
              onChange={(e) => setMode(e.target.value as "receive" | "adjust")}
            >
              <option value="receive">{t("receive")}</option>
              <option value="adjust">{t("adjust")}</option>
            </Select>
          )}
        </Field>
        <div className="hidden sm:block" />
        <KitPointSelects
          options={options}
          kitId={kitId}
          pointId={pointId}
          onKit={setKitId}
          onPoint={setPointId}
          required
          shown={shown}
        />
        <Field
          label={mode === "receive" ? t("quantity") : t("delta")}
          hint={mode === "adjust" ? t("deltaHint") : undefined}
          error={shown && !qtyOk ? t("problem.quantity") : undefined}
          required
        >
          {(p) => (
            <Input
              {...p}
              inputMode="numeric"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
            />
          )}
        </Field>
        <Field
          label={t("note")}
          error={shown && !noteOk ? t("problem.note") : undefined}
          required={mode === "adjust"}
        >
          {(p) => (
            <Textarea
              {...p}
              rows={2}
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          )}
        </Field>
        <div className="sm:col-span-2">
          <Button
            type="submit"
            variant="primary-light"
            size="sm"
            loading={busy}
            loadingLabel={t("saving")}
          >
            {mode === "receive" ? t("submitReceive") : t("submitAdjust")}
          </Button>
        </div>
      </form>
      {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
      <SuccessNotice message={notice} />
    </Card>
  );
}

export function StockTab({
  api,
}: {
  api: Pick<AdminSamagriApi, "kits" | "pickupPoints" | "stock" | "receive" | "adjust">;
}) {
  const t = useTranslations("adminSamagri.stock");
  const describe = useIdentityErrorMessage();
  const locale = useLocale();
  const { state: options, reload } = useOptions(api);
  const [kitId, setKitId] = useState("");
  const [pointId, setPointId] = useState("");
  const [version, setVersion] = useState(0);
  const loadStock = useCallback(
    () => api.stock({ kitId: kitId || undefined, pickupPointId: pointId || undefined }),
    // `version` re-reads after a receive or adjust.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api, kitId, pointId, version],
  );
  const { state: stock, reload: reloadStock } = useResource<{ items: StockRow[] }>(
    loadStock,
  );

  if (options.status === "loading") return <ListSkeleton rows={2} label={t("loading")} />;
  if (options.status === "error")
    return (
      <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
        {describe(options.error)}
      </ErrorNotice>
    );
  const kitName = (id: string) => {
    const k = options.data.kits.find((x) => x.id === id);
    return k ? `${k.sku} · ${locale === "hi" ? k.nameHi : k.nameEn}` : shortId(id);
  };
  const pointName = (id: string) => {
    const p = options.data.points.find((x) => x.id === id);
    return p ? `${p.name} · ${p.city}` : shortId(id);
  };
  return (
    <div className="flex flex-col gap-6">
      <StockForm
        options={options.data}
        api={api}
        onDone={() => setVersion((n) => n + 1)}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <KitPointSelects
          options={options.data}
          kitId={kitId}
          pointId={pointId}
          onKit={setKitId}
          onPoint={setPointId}
        />
      </div>
      {stock.status === "loading" ? <ListSkeleton rows={2} label={t("loading")} /> : null}
      {stock.status === "error" ? (
        <ErrorNotice onRetry={reloadStock} retryLabel={t("retry")}>
          {describe(stock.error)}
        </ErrorNotice>
      ) : null}
      {stock.status === "ready" && stock.data.items.length === 0 ? (
        <p className="type-body text-ctx-muted">{t("empty")}</p>
      ) : null}
      {stock.status === "ready" && stock.data.items.length > 0 ? (
        <ul className="flex flex-col gap-3" data-testid="stock-list">
          {stock.data.items.map((s) => (
            <li key={`${s.kitId}:${s.pickupPointId}`}>
              <Card className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="type-label [overflow-wrap:anywhere] text-ctx-heading">
                    {kitName(s.kitId)}
                  </p>
                  <p className="type-body-sm text-ctx-muted">
                    {pointName(s.pickupPointId)} ·{" "}
                    {formatDateTimeIst(s.updatedAt, locale)}
                  </p>
                </div>
                <Badge variant={s.onHand > 0 ? "success" : "warning"}>
                  {t("onHand", { count: s.onHand })}
                </Badge>
              </Card>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

const UNIT_TONE: Record<UnitStatus, "success" | "warning" | "neutral" | "error"> = {
  issued: "warning",
  picked_up: "success",
  used: "success",
  void: "error",
};

function IssueForm({
  options,
  api,
  onDone,
}: {
  options: Options;
  api: Pick<AdminSamagriApi, "issue">;
  onDone: () => void;
}) {
  const t = useTranslations("adminSamagri.units.issue");
  const describe = useIdentityErrorMessage();
  const [kitId, setKitId] = useState("");
  const [pointId, setPointId] = useState("");
  const [count, setCount] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const n = parseIntIn(count, 1, 200);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setShown(true);
    if (!kitId || !pointId || n === null) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.issue({ kitId, pickupPointId: pointId, count: n });
      setNotice(t("done", { count: r.items.length }));
      setCount("");
      setShown(false);
      onDone();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="flex flex-col gap-3" data-testid="issue-form">
      <h2 className="type-h3 text-ctx-heading">{t("title")}</h2>
      <p className="type-body-sm text-ctx-body">{t("body")}</p>
      <form onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-3">
        <KitPointSelects
          options={options}
          kitId={kitId}
          pointId={pointId}
          onKit={setKitId}
          onPoint={setPointId}
          required
          shown={shown}
        />
        <Field
          label={t("count")}
          hint={t("countHint")}
          error={shown && n === null ? t("problem") : undefined}
          required
        >
          {(p) => (
            <Input
              {...p}
              inputMode="numeric"
              value={count}
              onChange={(e) => setCount(e.target.value)}
            />
          )}
        </Field>
        <div className="sm:col-span-3">
          <Button
            type="submit"
            variant="primary-light"
            size="sm"
            loading={busy}
            loadingLabel={t("issuing")}
          >
            {t("submit")}
          </Button>
        </div>
      </form>
      {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
      <SuccessNotice message={notice} />
    </Card>
  );
}

function UnitCard({
  unit,
  api,
  reload,
}: {
  unit: KitUnit;
  api: Pick<AdminSamagriApi, "label" | "voidUnit">;
  reload: () => void;
}) {
  const t = useTranslations("adminSamagri.units");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const [error, setError] = useState<unknown>(null);
  const [blocked, setBlocked] = useState(false);
  const [showQr, setShowQr] = useState(false);

  async function print() {
    setError(null);
    setBlocked(false);
    try {
      const label = await api.label(unit.id);
      if (!printLabel(label, window.location.origin, locale)) setBlocked(true);
    } catch (e) {
      setError(e);
    }
  }
  return (
    <Card className="flex flex-col gap-3" data-testid={`unit-${unit.id}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="type-label font-mono tracking-widest text-ctx-heading">
          {unit.code}
        </p>
        <Badge variant={UNIT_TONE[unit.status] ?? "neutral"}>
          {labelOr(t, `status.${unit.status}`, unit.status)}
        </Badge>
      </div>
      <p className="type-body-sm text-ctx-muted">
        {t("issuedOn", { date: formatDateTimeIst(unit.createdAt, locale) })}
        {unit.pickedUpAt
          ? ` · ${t("pickedUpOn", { date: formatDateTimeIst(unit.pickedUpAt, locale) })}`
          : ""}
        {unit.voidReason ? ` · ${t("voidedFor", { reason: unit.voidReason })}` : ""}
      </p>
      {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
      {blocked ? <ErrorNotice>{t("popupBlocked")}</ErrorNotice> : null}
      <div className="flex flex-wrap items-start gap-2">
        <Button variant="primary-light" size="sm" onClick={() => void print()}>
          {t("print")}
        </Button>
        <Button
          variant="secondary-light"
          size="sm"
          aria-expanded={showQr}
          onClick={() => setShowQr((v) => !v)}
        >
          {showQr ? t("hideQr") : t("showQr")}
        </Button>
        {unit.status === "issued" ? (
          <ReasonAction
            label={t("void")}
            reasonLabel={t("voidReason")}
            confirmText={t("voidConfirm")}
            onSubmit={async (reason) => {
              await api.voidUnit(unit.id, reason);
              reload();
            }}
          />
        ) : null}
      </div>
      {showQr ? (
        <QrCode
          value={unit.payload}
          label={t("qrLabel", { code: unit.code })}
          size={176}
          className="rounded border border-ctx-line"
        />
      ) : null}
    </Card>
  );
}

export function UnitsTab({
  api,
}: {
  api: Pick<
    AdminSamagriApi,
    "kits" | "pickupPoints" | "units" | "issue" | "label" | "voidUnit"
  >;
}) {
  const t = useTranslations("adminSamagri.units");
  const describe = useIdentityErrorMessage();
  const { state: options, reload: reloadOptions } = useOptions(api);
  const [kitId, setKitId] = useState("");
  const [pointId, setPointId] = useState("");
  const [status, setStatus] = useState<UnitStatus | "">("");
  const list = usePagedList<KitUnit>(`${kitId}|${pointId}|${status}`, (cursor) =>
    api.units({
      kitId: kitId || undefined,
      pickupPointId: pointId || undefined,
      status: status || undefined,
      cursor,
    }),
  );
  if (options.status === "loading") return <ListSkeleton rows={2} label={t("loading")} />;
  if (options.status === "error")
    return (
      <ErrorNotice onRetry={reloadOptions} retryLabel={t("retry")}>
        {describe(options.error)}
      </ErrorNotice>
    );
  return (
    <div className="flex flex-col gap-6">
      <IssueForm options={options.data} api={api} onDone={list.reload} />
      <div className="grid gap-4 sm:grid-cols-3">
        <KitPointSelects
          options={options.data}
          kitId={kitId}
          pointId={pointId}
          onKit={setKitId}
          onPoint={setPointId}
        />
        <Field label={t("filterStatus")}>
          {(p) => (
            <Select
              {...p}
              value={status}
              onChange={(e) => setStatus(e.target.value as UnitStatus | "")}
            >
              <option value="">{t("any")}</option>
              {UNIT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`status.${s}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <ListFrame
        state={list.state}
        retry={list.retry}
        more={list.more}
        moreBusy={list.moreBusy}
        moreError={list.moreError}
        empty={t("empty")}
        render={(items) => (
          <ul className="flex flex-col gap-3" data-testid="units-list">
            {items.map((u) => (
              <li key={u.id}>
                <UnitCard unit={u} api={api} reload={list.reload} />
              </li>
            ))}
          </ul>
        )}
      />
    </div>
  );
}
