import { useCallback, useState } from "react";
import { View } from "react-native";
import { EmptyState, LoadBoundary, PortalScreen, WriteNotice } from "../../components/portal";
import { SlotCard, SlotCreateForm } from "../../components/slots";
import { BigButton, Body, Card, ChoiceField, Field, H1, H2 } from "../../components/ui";
import { addDays, todayIst } from "../../lib/range";
import type { PortalSlot } from "../../lib/types";
import { usePortal } from "../../state/portal";
import { useLoad } from "../../state/use-load";
import { pickName, useT } from "../../strings";

/** Slots starting in a range (default: today to +30 days) with the temple's decisions, and a way to add new ones. */
export default function Slots() {
  const { tp, tl, locale } = useT();
  const { api, caps } = usePortal();
  const [from, setFrom] = useState(() => todayIst());
  const [to, setTo] = useState(() => addDays(todayIst(), 30));
  const [pujaId, setPujaId] = useState("");
  const [status, setStatus] = useState("");
  const [adding, setAdding] = useState(false);
  const [addPuja, setAddPuja] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const pujas = useLoad(useCallback(() => api.pujas.list(), [api]));
  const load = useCallback(() => api.slots.list({ from, to, pujaId: pujaId || undefined, status: status || undefined }), [api, from, to, pujaId, status]);
  const { state, reload, refresh } = useLoad(load);
  const pujaItems = pujas.state.status === "ready" ? pujas.state.data.items : [];
  const capacityOf = (slot: PortalSlot) => pujaItems.find((p) => p.id === slot.templePujaId)?.capacity ?? null;
  const selectedPuja = pujaItems.find((p) => p.id === addPuja) ?? null;
  const rangeBad = !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to;
  return (
    <PortalScreen>
      <H1>{tp("slots.title")}</H1>
      <Body muted>{tp("slots.lead")}</Body>
      <View style={{ height: 12 }} />
      <WriteNotice />
      {notice ? <Body>{notice}</Body> : null}
      {caps.canDecide ? <BigButton label={tp("slots.add")} disabled={!caps.canWriteNow} onPress={() => setAdding((v) => !v)} /> : null}
      {adding && caps.canWriteNow ? (
        <Card>
          <H2>{tp("slots.addTitle")}</H2>
          <ChoiceField label={tp("slots.addPuja")} value={addPuja} onChange={setAddPuja} options={pujaItems.map((p) => ({ value: p.id, label: pickName(p.name, p.nameHi, locale) }))} />
          {selectedPuja ? (
            <SlotCreateForm
              key={selectedPuja.id}
              puja={selectedPuja}
              onCancel={() => setAdding(false)}
              onCreated={() => {
                setAdding(false);
                setNotice(tp("slots.created"));
                void refresh();
              }}
            />
          ) : null}
        </Card>
      ) : null}
      <Field label={tp("slots.from")} value={from} onChangeText={(v) => setFrom(v.trim())} placeholder={tl("dateHint")} keyboardType="numbers-and-punctuation" maxLength={10} />
      <Field label={tp("slots.to")} value={to} onChangeText={(v) => setTo(v.trim())} placeholder={tl("dateHint")} keyboardType="numbers-and-punctuation" maxLength={10} error={rangeBad ? tp("slots.rangeProblem") : null} />
      <ChoiceField label={tp("slots.puja")} value={pujaId} onChange={setPujaId} options={[{ value: "", label: tp("slots.any") }, ...pujaItems.map((p) => ({ value: p.id, label: pickName(p.name, p.nameHi, locale) }))]} />
      <ChoiceField label={tp("slots.status")} value={status} onChange={setStatus} options={[{ value: "", label: tp("slots.any") }, ...["open", "closed", "cancelled"].map((s) => ({ value: s, label: tp(`slots.statusName.${s}`) }))]} />
      {rangeBad ? null : (
        <LoadBoundary state={state} onRetry={reload}>
          {({ items }) => (items.length === 0 ? <EmptyState>{tp("slots.empty")}</EmptyState> : <View>{items.map((slot) => <SlotCard key={slot.id} slot={slot} pujaCapacity={capacityOf(slot)} onChanged={() => void refresh()} />)}</View>)}
        </LoadBoundary>
      )}
    </PortalScreen>
  );
}
