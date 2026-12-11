import { useRouter } from "expo-router";
import { useState } from "react";
import { Text, View } from "react-native";
import { spacing } from "@tredeva/shared";
import { useTheme } from "@tredeva/app-kit";
import { buildLinkPatch, buildSlotCapacity, buildSlotCreate, slotEditable, slotReopenable } from "../lib/direct";
import type { PortalPuja, PortalSlot, SlotPatch } from "../lib/types";
import { formatTimeIst, formatDateTimeIst } from "../lib/time";
import { usePortal } from "../state/portal";
import { useAction } from "../state/use-load";
import { pickName, useT } from "../strings";
import { DateTime, PendingRequests, StatusBadge } from "./portal";
import { RequestSheet } from "./request-sheet";
import { Banner, BigButton, Card, Field } from "./ui";

/** Creates a future slot for a temple puja (manager+). The API checks overlap and capacity again. */
export function SlotCreateForm({ puja, onCreated, onCancel }: { puja: PortalPuja; onCreated: (slot: PortalSlot) => void; onCancel?: () => void }) {
  const { tp, tl, err } = useT();
  const { api } = usePortal();
  const { busy, error, run } = useAction(err);
  const [starts, setStarts] = useState("");
  const [ends, setEnds] = useState("");
  const [capacity, setCapacity] = useState(String(puja.capacity));
  const [shown, setShown] = useState(false);
  // "2026-12-01 06:30" is accepted as well as "2026-12-01T06:30" (a phone keyboard has no easy "T").
  const norm = (v: string) => v.trim().replace(" ", "T");
  const built = buildSlotCreate({ starts: norm(starts), ends: norm(ends), capacity }, puja.capacity);
  const problem = shown && !built.ok ? built.problem : null;
  const msg = (p: string) => tp(`slotForm.problem.${p}`, { max: puja.capacity });
  async function submit() {
    setShown(true);
    if (!built.ok) return;
    const r = await run(() => api.pujas.createSlot(puja.id, built.body));
    if (r.ok) onCreated(r.value);
  }
  return (
    <View>
      <Field label={tp("slotForm.starts")} value={starts} onChangeText={setStarts} placeholder={tl("dateTimeHint")} hint={tp("slotForm.istHint")} error={problem === "times" || problem === "past" ? msg(problem) : null} keyboardType="numbers-and-punctuation" maxLength={16} />
      <Field label={tp("slotForm.ends")} value={ends} onChangeText={setEnds} placeholder={tl("dateTimeHint")} error={problem === "order" || problem === "tooLong" ? msg(problem) : null} keyboardType="numbers-and-punctuation" maxLength={16} />
      <Field label={tp("slotForm.capacity")} value={capacity} onChangeText={setCapacity} keyboardType="number-pad" hint={tp("slotForm.capacityHint", { max: puja.capacity })} error={problem === "capacity" || problem === "tooMany" ? msg(problem) : null} />
      {error ? <Banner tone="error">{error}</Banner> : null}
      <BigButton label={busy ? tp("slotForm.creating") : tp("slotForm.create")} busy={busy} onPress={() => void submit()} />
      {onCancel ? <BigButton variant="secondary" label={tp("slotForm.cancel")} disabled={busy} onPress={onCancel} /> : null}
    </View>
  );
}

function LinkEditor({ field, has, slotId, onChanged }: { field: "streamUrl" | "recordingUrl"; has: boolean; slotId: string; onChanged: (slot: PortalSlot) => void }) {
  const { tp, err } = useT();
  const { api } = usePortal();
  const { busy, error, run } = useAction(err);
  const [text, setText] = useState("");
  const [bad, setBad] = useState(false);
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
    <View>
      <Field label={tp(field === "streamUrl" ? "slots.streamLink" : "slots.recordingLink")} value={text} onChangeText={setText} keyboardType="url" hint={has ? tp("slots.linkSetHint") : tp("slots.linkEmptyHint")} error={bad ? tp("slots.linkInvalid") : null} />
      {error ? <Banner tone="error">{error}</Banner> : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        <BigButton compact label={has ? tp("slots.replaceLink") : tp("slots.saveLink")} disabled={busy || text.trim() === ""} onPress={() => void save()} />
        {has ? <BigButton compact variant="secondary" label={tp("slots.removeLink")} disabled={busy} onPress={() => void remove()} /> : null}
      </View>
    </View>
  );
}

type Panel = "capacity" | "links" | null;

/** One slot with its decisions (close/reopen, capacity, links) and the cancel request. */
export function SlotCard({ slot, pujaCapacity, onChanged }: { slot: PortalSlot; pujaCapacity: number | null; onChanged: (slot: PortalSlot) => void }) {
  const { tp, err, locale } = useT();
  const theme = useTheme();
  const router = useRouter();
  const { api, caps } = usePortal();
  const { busy, error, run } = useAction(err);
  const [panel, setPanel] = useState<Panel>(null);
  const [capacity, setCapacity] = useState(String(slot.capacity));
  const [capacityProblem, setCapacityProblem] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const editable = slotEditable(slot);
  const canAct = caps.canWriteNow && editable;
  const reopenable = slotReopenable(slot);
  const seatsLeft = Math.max(0, slot.capacity - slot.booked);

  async function patch(body: SlotPatch, message: string) {
    const r = await run(() => api.slots.update(slot.id, body));
    if (r.ok) {
      onChanged(r.value);
      setNotice(message);
      return true;
    }
    return false;
  }
  async function saveCapacity() {
    const built = buildSlotCapacity(capacity, slot.booked, pujaCapacity);
    if (!built.ok) {
      setCapacityProblem(tp(`slots.capacityProblem.${built.problem}`, { booked: slot.booked, max: pujaCapacity ?? slot.capacity }));
      return;
    }
    setCapacityProblem(null);
    if (await patch(built.patch, tp("slots.capacitySaved"))) setPanel(null);
  }
  const name = pickName(slot.pujaName, slot.pujaNameHi, locale);
  return (
    <Card>
      <Text style={{ color: theme.text, fontSize: 17, fontWeight: "700" }}>{name}</Text>
      <Text style={{ color: theme.textMuted, fontSize: 14, marginBottom: spacing.xs }}>
        <DateTime iso={slot.startsAt} />
        {` – ${formatTimeIst(slot.endsAt, locale)}`}
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        <StatusBadge group="slotStatus" value={slot.status} />
      </View>
      <Text style={{ color: theme.text, fontSize: 15 }}>{tp("slots.seats", { booked: slot.booked, capacity: slot.capacity, left: seatsLeft })}</Text>
      <Text style={{ color: theme.textMuted, fontSize: 14, marginBottom: spacing.sm }}>{`${slot.hasStream ? tp("slots.hasStream") : tp("slots.noStream")} · ${slot.hasRecording ? tp("slots.hasRecording") : tp("slots.noRecording")}`}</Text>
      <PendingRequests refs={slot.pendingRequests} />
      {notice ? <Banner tone="ok">{notice}</Banner> : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        <BigButton compact variant="secondary" label={tp("slots.roster")} onPress={() => router.push(`/slots/${slot.id}` as never)} />
        {canAct && slot.status === "open" ? <BigButton compact variant="secondary" label={tp("slots.close")} disabled={busy} onPress={() => void patch({ status: "closed" }, tp("slots.closed"))} /> : null}
        {canAct && reopenable ? <BigButton compact variant="secondary" label={tp("slots.reopen")} disabled={busy} onPress={() => void patch({ status: "open" }, tp("slots.reopened"))} /> : null}
        {canAct ? (
          <>
            <BigButton compact variant="ghost" label={tp("slots.changeCapacity")} onPress={() => setPanel(panel === "capacity" ? null : "capacity")} />
            <BigButton compact variant="ghost" label={tp("slots.links")} onPress={() => setPanel(panel === "links" ? null : "links")} />
          </>
        ) : null}
        {caps.canWriteNow && editable && slot.booked > 0 ? <BigButton compact variant="ghost" label={tp("slots.requestCancel")} onPress={() => setCancelOpen(true)} /> : null}
      </View>
      {slot.status === "open" && caps.canWriteNow && editable && slot.booked > 0 ? <Text style={{ color: theme.textMuted, fontSize: 13, marginBottom: spacing.sm }}>{tp("slots.cancelExplain")}</Text> : null}
      {panel === "capacity" ? (
        <View>
          <Field label={tp("slots.newCapacity")} value={capacity} onChangeText={setCapacity} keyboardType="number-pad" error={capacityProblem} hint={tp("slots.capacityHint", { booked: slot.booked })} />
          <BigButton compact label={tp("slots.saveCapacity")} disabled={busy} onPress={() => void saveCapacity()} />
        </View>
      ) : null}
      {panel === "links" ? (
        <View>
          <Text style={{ color: theme.textMuted, fontSize: 13, marginBottom: spacing.sm }}>{tp("slots.linksExplain")}</Text>
          <LinkEditor field="streamUrl" has={slot.hasStream} slotId={slot.id} onChanged={(s) => { onChanged(s); setNotice(tp("slots.linkSaved")); }} />
          <LinkEditor field="recordingUrl" has={slot.hasRecording} slotId={slot.id} onChanged={(s) => { onChanged(s); setNotice(tp("slots.linkSaved")); }} />
        </View>
      ) : null}
      {error ? <Banner tone="error">{error}</Banner> : null}
      <RequestSheet visible={cancelOpen} kind="slot_cancel" target={{ id: slot.id, label: `${name}, ${formatDateTimeIst(slot.startsAt, locale)}` }} onClose={() => setCancelOpen(false)} onFiled={() => setNotice(tp("slots.cancelFiled"))} />
    </Card>
  );
}
