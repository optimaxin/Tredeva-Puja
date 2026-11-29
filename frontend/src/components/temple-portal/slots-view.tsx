"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useState, type FormEvent } from "react";
import { ErrorNotice, SuccessNotice } from "@/components/account/feedback";
import { useApiAction } from "@/components/pandit/use-api-action";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/field";
import { Link } from "@/i18n/navigation";
import { formatTimeIst } from "@/lib/bookings/time";
import { exportFilename, exportPath } from "@/lib/temple-portal/csv";
import { pickName } from "@/lib/temples/format";
import {
  buildLinkPatch,
  buildSlotCapacity,
  buildSlotCreate,
  slotEditable,
  slotReopenable,
} from "@/lib/temple-portal/direct";
import { addDays, todayIst } from "@/lib/temple-portal/range";
import type { PortalPuja, PortalSlot } from "@/lib/temple-portal/types";
import { istDateKey } from "@/lib/bookings/time";
import {
  DateTime,
  DownloadButton,
  EmptyState,
  LoadBoundary,
  PendingRequests,
  StatusBadge,
  WriteNotice,
} from "./common";
import { DataTable } from "./data-table";
import { useTemplePortal } from "./portal-context";
import { RequestSheet } from "./request-sheet";
import { TempleShell } from "./temple-shell";
import { useLoad } from "./use-load";

/** Creates a future slot for a temple puja (manager+). The API checks overlap and capacity again. */
export function SlotCreateForm({
  puja,
  onCreated,
  onCancel,
}: {
  puja: PortalPuja;
  onCreated: (slot: PortalSlot) => void;
  onCancel?: () => void;
}) {
  const t = useTranslations("templePortal.slotForm");
  const { api } = useTemplePortal();
  const { busy, error, run } = useApiAction();
  const [starts, setStarts] = useState("");
  const [ends, setEnds] = useState("");
  const [capacity, setCapacity] = useState(String(puja.capacity));
  const [shown, setShown] = useState(false);
  const built = buildSlotCreate({ starts, ends, capacity }, puja.capacity);
  const problem = shown && !built.ok ? built.problem : null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setShown(true);
    if (!built.ok) return;
    const r = await run(() => api.pujas.createSlot(puja.id, built.body));
    if (r.ok) onCreated(r.value);
  }

  return (
    <form
      noValidate
      onSubmit={submit}
      className="grid gap-4 sm:grid-cols-2"
      data-testid="slot-create-form"
    >
      <Field
        label={t("starts")}
        required
        error={
          problem === "times" || problem === "past" ? t(`problem.${problem}`) : undefined
        }
        hint={t("istHint")}
      >
        {(p) => (
          <Input
            {...p}
            type="datetime-local"
            value={starts}
            onChange={(e) => setStarts(e.target.value)}
          />
        )}
      </Field>
      <Field
        label={t("ends")}
        required
        error={
          problem === "order" || problem === "tooLong"
            ? t(`problem.${problem}`)
            : undefined
        }
      >
        {(p) => (
          <Input
            {...p}
            type="datetime-local"
            value={ends}
            onChange={(e) => setEnds(e.target.value)}
          />
        )}
      </Field>
      <Field
        label={t("capacity")}
        required
        hint={t("capacityHint", { max: puja.capacity })}
        error={
          problem === "capacity" || problem === "tooMany"
            ? t(`problem.${problem}`, { max: puja.capacity })
            : undefined
        }
      >
        {(p) => (
          <Input
            {...p}
            inputMode="numeric"
            value={capacity}
            onChange={(e) => setCapacity(e.target.value)}
          />
        )}
      </Field>
      {error ? (
        <div className="sm:col-span-2">
          <ErrorNotice>{error}</ErrorNotice>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-3 sm:col-span-2">
        <Button type="submit" disabled={busy}>
          {busy ? t("creating") : t("create")}
        </Button>
        {onCancel ? (
          <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
            {t("cancel")}
          </Button>
        ) : null}
      </div>
    </form>
  );
}

type Panel = "capacity" | "links" | null;

function LinkEditor({
  field,
  has,
  slotId,
  onChanged,
}: {
  field: "streamUrl" | "recordingUrl";
  has: boolean;
  slotId: string;
  onChanged: (slot: PortalSlot) => void;
}) {
  const t = useTranslations("templePortal.slots");
  const { api } = useTemplePortal();
  const { busy, error, run } = useApiAction();
  const [text, setText] = useState("");
  const [bad, setBad] = useState(false);
  const label = t(field === "streamUrl" ? "streamLink" : "recordingLink");

  async function save() {
    const built = buildLinkPatch(field, text);
    if (!built.ok || text.trim() === "") {
      setBad(true);
      return;
    }
    setBad(false);
    const r = await run(() => api.slots.update(slotId, built.patch));
    if (r.ok) {
      setText("");
      onChanged(r.value);
    }
  }
  async function remove() {
    const r = await run(() => api.slots.update(slotId, { [field]: null }));
    if (r.ok) onChanged(r.value);
  }

  return (
    <div className="flex flex-col gap-3">
      <Field
        label={label}
        hint={has ? t("linkSetHint") : t("linkEmptyHint")}
        error={bad ? t("linkInvalid") : undefined}
      >
        {(p) => (
          <Input
            {...p}
            type="url"
            inputMode="url"
            autoComplete="off"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        )}
      </Field>
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      <div className="flex flex-wrap gap-3">
        <Button
          type="button"
          size="sm"
          disabled={busy || text.trim() === ""}
          onClick={() => void save()}
        >
          {has ? t("replaceLink") : t("saveLink")}
        </Button>
        {has ? (
          <Button
            type="button"
            size="sm"
            variant="secondary-light"
            disabled={busy}
            onClick={() => void remove()}
          >
            {t("removeLink")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** One slot with its decisions (close/reopen, capacity, links) and the cancel request. */
export function SlotCard({
  slot,
  pujaCapacity,
  onChanged,
}: {
  slot: PortalSlot;
  pujaCapacity: number | null;
  onChanged: (slot: PortalSlot) => void;
}) {
  const t = useTranslations("templePortal.slots");
  const locale = useLocale();
  const { api, caps } = useTemplePortal();
  const { busy, error, run } = useApiAction();
  const [panel, setPanel] = useState<Panel>(null);
  const [capacity, setCapacity] = useState(String(slot.capacity));
  const [capacityProblem, setCapacityProblem] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const editable = slotEditable(slot);
  const canAct = caps.canWriteNow && editable;
  const reopenable = slotReopenable(slot);
  const seatsLeft = Math.max(0, slot.capacity - slot.booked);

  async function patch(body: Parameters<typeof api.slots.update>[1], message: string) {
    const r = await run(() => api.slots.update(slot.id, body));
    if (r.ok) {
      onChanged(r.value);
      setNotice(message);
      return true;
    }
    return false;
  }

  async function saveCapacity(e: FormEvent) {
    e.preventDefault();
    const built = buildSlotCapacity(capacity, slot.booked, pujaCapacity);
    if (!built.ok) {
      setCapacityProblem(
        t(`capacityProblem.${built.problem}`, {
          booked: slot.booked,
          max: pujaCapacity ?? slot.capacity,
        }),
      );
      return;
    }
    setCapacityProblem(null);
    if (await patch(built.patch, t("capacitySaved"))) setPanel(null);
  }

  const start = slot.startsAt;
  return (
    <Card className="flex flex-col gap-4" data-testid={`slot-${slot.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="type-h3 [overflow-wrap:anywhere] text-ctx-heading">
            {pickName(slot.pujaName, slot.pujaNameHi, locale)}
          </h2>
          <p className="type-body-sm text-ctx-body">
            <DateTime iso={start} /> – {formatTimeIst(slot.endsAt, locale)}
          </p>
        </div>
        <StatusBadge group="slotStatus" value={slot.status} />
      </div>
      <p className="type-body-sm text-ctx-body">
        {t("seats", { booked: slot.booked, capacity: slot.capacity, left: seatsLeft })}
      </p>
      <p className="type-body-sm text-ctx-muted">
        {slot.hasStream ? t("hasStream") : t("noStream")} ·{" "}
        {slot.hasRecording ? t("hasRecording") : t("noRecording")}
      </p>
      <PendingRequests refs={slot.pendingRequests} />
      <SuccessNotice message={notice} />

      <div className="flex flex-wrap gap-3">
        <Button asChild variant="secondary-light" size="sm">
          <Link href={`/temple-portal/slots/${slot.id}`}>{t("roster")}</Link>
        </Button>
        {canAct && slot.status === "open" ? (
          <Button
            type="button"
            variant="secondary-light"
            size="sm"
            disabled={busy}
            onClick={() => void patch({ status: "closed" }, t("closed"))}
          >
            {t("close")}
          </Button>
        ) : null}
        {canAct && reopenable ? (
          <Button
            type="button"
            variant="secondary-light"
            size="sm"
            disabled={busy}
            onClick={() => void patch({ status: "open" }, t("reopened"))}
          >
            {t("reopen")}
          </Button>
        ) : null}
        {canAct ? (
          <>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-expanded={panel === "capacity"}
              onClick={() => setPanel(panel === "capacity" ? null : "capacity")}
            >
              {t("changeCapacity")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-expanded={panel === "links"}
              onClick={() => setPanel(panel === "links" ? null : "links")}
            >
              {t("links")}
            </Button>
          </>
        ) : null}
        {caps.canWriteNow && editable && slot.booked > 0 ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setCancelOpen(true)}
          >
            {t("requestCancel")}
          </Button>
        ) : null}
      </div>
      {slot.status === "open" && caps.canWriteNow && editable && slot.booked > 0 ? (
        <p className="type-body-sm text-ctx-muted">{t("cancelExplain")}</p>
      ) : null}

      {panel === "capacity" ? (
        <form noValidate onSubmit={saveCapacity} className="flex flex-col gap-3">
          <Field
            label={t("newCapacity")}
            error={capacityProblem ?? undefined}
            hint={t("capacityHint", { booked: slot.booked })}
          >
            {(p) => (
              <Input
                {...p}
                inputMode="numeric"
                value={capacity}
                onChange={(e) => setCapacity(e.target.value)}
              />
            )}
          </Field>
          <div>
            <Button type="submit" size="sm" disabled={busy}>
              {t("saveCapacity")}
            </Button>
          </div>
        </form>
      ) : null}
      {panel === "links" ? (
        <div className="flex flex-col gap-4">
          <p className="type-body-sm text-ctx-muted">{t("linksExplain")}</p>
          <LinkEditor
            field="streamUrl"
            has={slot.hasStream}
            slotId={slot.id}
            onChanged={(s) => {
              onChanged(s);
              setNotice(t("linkSaved"));
            }}
          />
          <LinkEditor
            field="recordingUrl"
            has={slot.hasRecording}
            slotId={slot.id}
            onChanged={(s) => {
              onChanged(s);
              setNotice(t("linkSaved"));
            }}
          />
        </div>
      ) : null}
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}

      <RequestSheet
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        kind="slot_cancel"
        target={{
          id: slot.id,
          label: `${pickName(slot.pujaName, slot.pujaNameHi, locale)}, ${formatTimeIst(start, locale)}`,
        }}
        onFiled={() => setNotice(t("cancelFiled"))}
      />
    </Card>
  );
}

/** /temple-portal/slots: upcoming slots with the temple's decisions and a way to add new ones. */
export function SlotsView() {
  const t = useTranslations("templePortal.slots");
  const locale = useLocale();
  const { api, caps } = useTemplePortal();
  const [from, setFrom] = useState(() => todayIst());
  const [to, setTo] = useState(() => addDays(todayIst(), 30));
  const [pujaId, setPujaId] = useState("");
  const [status, setStatus] = useState("");
  const [adding, setAdding] = useState(false);
  const [addPuja, setAddPuja] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  const loadPujas = useCallback(() => api.pujas.list(), [api]);
  const pujas = useLoad(loadPujas);
  const load = useCallback(
    () =>
      api.slots.list({
        from,
        to,
        pujaId: pujaId || undefined,
        status: status || undefined,
      }),
    [api, from, to, pujaId, status],
  );
  const { state, reload, refresh } = useLoad(load);
  const pujaItems = pujas.state.status === "ready" ? pujas.state.data.items : [];
  const capacityOf = (slot: PortalSlot) =>
    pujaItems.find((p) => p.id === slot.templePujaId)?.capacity ?? null;
  const selectedPuja = pujaItems.find((p) => p.id === addPuja) ?? null;
  const rangeBad = from === "" || to === "" || from > to;

  return (
    <TempleShell
      title={t("title")}
      lead={t("lead")}
      actions={
        caps.canDecide ? (
          <Button
            variant="primary-light"
            disabled={!caps.canWriteNow}
            onClick={() => setAdding((v) => !v)}
            aria-expanded={adding}
          >
            {t("add")}
          </Button>
        ) : null
      }
    >
      <div className="flex flex-col gap-6">
        <WriteNotice />
        <SuccessNotice message={notice} />
        {adding && caps.canWriteNow ? (
          <Card data-testid="add-slot">
            <h2 className="mb-4 type-h3 text-ctx-heading">{t("addTitle")}</h2>
            <div className="mb-4 max-w-md">
              <Field label={t("addPuja")} required>
                {(p) => (
                  <Select
                    {...p}
                    value={addPuja}
                    onChange={(e) => setAddPuja(e.target.value)}
                  >
                    <option value="">{t("choosePuja")}</option>
                    {pujaItems.map((x) => (
                      <option key={x.id} value={x.id}>
                        {locale === "hi" && x.nameHi ? x.nameHi : x.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </div>
            {selectedPuja ? (
              <SlotCreateForm
                key={selectedPuja.id}
                puja={selectedPuja}
                onCancel={() => setAdding(false)}
                onCreated={() => {
                  setAdding(false);
                  setNotice(t("created"));
                  void refresh();
                }}
              />
            ) : null}
          </Card>
        ) : null}

        <div
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
          role="search"
          aria-label={t("filters")}
        >
          <Field label={t("from")}>
            {(p) => (
              <Input
                {...p}
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            )}
          </Field>
          <Field label={t("to")} error={rangeBad ? t("rangeProblem") : undefined}>
            {(p) => (
              <Input
                {...p}
                type="date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            )}
          </Field>
          <Field label={t("puja")}>
            {(p) => (
              <Select {...p} value={pujaId} onChange={(e) => setPujaId(e.target.value)}>
                <option value="">{t("any")}</option>
                {pujaItems.map((x) => (
                  <option key={x.id} value={x.id}>
                    {locale === "hi" && x.nameHi ? x.nameHi : x.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t("status")}>
            {(p) => (
              <Select {...p} value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="">{t("any")}</option>
                {["open", "closed", "cancelled"].map((s) => (
                  <option key={s} value={s}>
                    {t(`statusName.${s as "open"}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>

        {rangeBad ? null : (
          <LoadBoundary state={state} onRetry={reload} rows={3}>
            {({ items }) =>
              items.length === 0 ? (
                <EmptyState>{t("empty")}</EmptyState>
              ) : (
                <ul className="grid gap-4 lg:grid-cols-2">
                  {items.map((slot) => (
                    <li key={slot.id} className="min-w-0">
                      <SlotCard
                        slot={slot}
                        pujaCapacity={capacityOf(slot)}
                        onChanged={() => void refresh()}
                      />
                    </li>
                  ))}
                </ul>
              )
            }
          </LoadBoundary>
        )}
      </div>
    </TempleShell>
  );
}

/** /temple-portal/slots/<id>: the confirmed attendees of a slot (names for the puja, nothing else). */
export function RosterView({ id }: { id: string }) {
  const t = useTranslations("templePortal.roster");
  const locale = useLocale();
  const { api, me, caps } = useTemplePortal();
  const load = useCallback(() => api.slots.roster(id), [api, id]);
  const { state, reload } = useLoad(load);
  return (
    <TempleShell
      title={t("title")}
      lead={t("lead")}
      actions={
        caps.canExport && state.status === "ready" ? (
          <DownloadButton
            label={t("export")}
            filename={exportFilename(me.temple.slug, "roster", {
              from: istDateKey(new Date(state.data.slot.startsAt)),
              to: istDateKey(new Date(state.data.slot.startsAt)),
            })}
            fetchBlob={() => api.exportCsv(exportPath("roster", undefined, id))}
          />
        ) : null
      }
    >
      <div className="flex flex-col gap-4">
        <Link
          href="/temple-portal/slots"
          className="inline-flex min-h-11 items-center type-body-sm text-ctx-muted hover:text-ctx-heading"
        >
          {t("back")}
        </Link>
        {!caps.canExport ? (
          <p className="type-body-sm text-ctx-muted" data-testid="no-export-note">
            {t("viewerNoExport")}
          </p>
        ) : null}
        <LoadBoundary state={state} onRetry={reload}>
          {({ slot, attendees }) => (
            <div className="flex flex-col gap-4">
              <Card>
                <h2 className="type-h3 [overflow-wrap:anywhere] text-ctx-heading">
                  {pickName(slot.pujaName, slot.pujaNameHi, locale)}
                </h2>
                <p className="type-body-sm text-ctx-body">
                  <DateTime iso={slot.startsAt} /> – {formatTimeIst(slot.endsAt, locale)}
                </p>
                <p className="mt-1 type-body-sm text-ctx-muted">
                  {t("seats", { booked: slot.booked, capacity: slot.capacity })}
                </p>
              </Card>
              {attendees.length === 0 ? (
                <EmptyState>{t("empty")}</EmptyState>
              ) : (
                <DataTable
                  caption={t("tableCaption")}
                  rows={attendees}
                  rowKey={(a) => a.reference}
                  columns={[
                    { key: "ref", header: t("colReference"), cell: (a) => a.reference },
                    {
                      key: "name",
                      header: t("colName"),
                      cell: (a) => a.devoteeName ?? "–",
                    },
                    {
                      key: "sankalp",
                      header: t("colSankalp"),
                      cell: (a) => a.sankalpNames ?? "–",
                    },
                    {
                      key: "mode",
                      header: t("colMode"),
                      cell: (a) => t(`mode.${a.viewingMode}`),
                    },
                  ]}
                />
              )}
              <p className="type-body-sm text-ctx-muted">{t("privacy")}</p>
            </div>
          )}
        </LoadBoundary>
      </div>
    </TempleShell>
  );
}
