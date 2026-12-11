import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { spacing } from "@tredeva/shared";
import { useTheme } from "@tredeva/app-kit";
import { EmptyState, LoadBoundary, PendingRequests, PortalScreen, WriteNotice } from "../components/portal";
import { RequestSheet, type RequestTarget } from "../components/request-sheet";
import { Banner, BigButton, Body, Card, Field, H1, Pill } from "../components/ui";
import { buildOfferingTextPatch, type OfferingTextDraft } from "../lib/direct";
import { formatMoney } from "../lib/money";
import type { PortalOffering } from "../lib/types";
import { usePortal } from "../state/portal";
import { useAction, useLoad } from "../state/use-load";
import { pickName, useT } from "../strings";

const rupees = (paise: number) => String(paise / 100);

function EditText({ offering, onSaved, onCancel }: { offering: PortalOffering; onSaved: () => void; onCancel: () => void }) {
  const { tp, err } = useT();
  const { api } = usePortal();
  const { busy, error, run } = useAction(err);
  const initial: OfferingTextDraft = { name: offering.name, nameHi: offering.nameHi ?? "", description: offering.description ?? "", descriptionHi: offering.descriptionHi ?? "" };
  const [d, setD] = useState(initial);
  const [shown, setShown] = useState(false);
  const built = buildOfferingTextPatch(initial, d);
  const problem = shown && !built.ok ? built.problem : null;
  const set = (patch: Partial<OfferingTextDraft>) => setD((p) => ({ ...p, ...patch }));
  async function submit() {
    setShown(true);
    if (!built.ok) return;
    const r = await run(() => api.offerings.update(offering.id, built.patch));
    if (r.ok) onSaved();
  }
  return (
    <View>
      <Body muted>{tp("offerings.editExplain")}</Body>
      <Field label={tp("offerings.name")} value={d.name} onChangeText={(name) => set({ name })} maxLength={120} autoCapitalize="sentences" error={problem === "name" ? tp("offerings.problem.name") : null} />
      <Field label={tp("offerings.nameHi")} value={d.nameHi} onChangeText={(nameHi) => set({ nameHi })} maxLength={120} autoCapitalize="sentences" />
      <Field label={tp("offerings.description")} value={d.description} onChangeText={(description) => set({ description })} multiline maxLength={1000} autoCapitalize="sentences" error={problem === "long" ? tp("offerings.problem.long") : null} />
      <Field label={tp("offerings.descriptionHi")} value={d.descriptionHi} onChangeText={(descriptionHi) => set({ descriptionHi })} multiline maxLength={1000} autoCapitalize="sentences" />
      {problem === "nothing" ? <Banner tone="info">{tp("offerings.problem.nothing")}</Banner> : null}
      {error ? <Banner tone="error">{error}</Banner> : null}
      <BigButton label={busy ? tp("offerings.saving") : tp("offerings.save")} busy={busy} onPress={() => void submit()} />
      <BigButton variant="secondary" label={tp("offerings.cancel")} disabled={busy} onPress={onCancel} />
    </View>
  );
}

function OfferingCard({ offering, onChanged, onRequestAmount }: { offering: PortalOffering; onChanged: () => void; onRequestAmount: (t: RequestTarget) => void }) {
  const { tp, err, locale } = useT();
  const theme = useTheme();
  const { api, caps } = usePortal();
  const { busy, error, run } = useAction(err);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const name = pickName(offering.name, offering.nameHi, locale);
  async function toggle() {
    const next = !offering.isActive;
    const r = await run(() => api.offerings.update(offering.id, { isActive: next }));
    if (r.ok) {
      setNotice(next ? tp("offerings.resumed") : tp("offerings.paused"));
      onChanged();
    }
  }
  const target: RequestTarget = {
    id: offering.id,
    label: name,
    currentAmount:
      offering.amountPaise !== null
        ? { mode: "fixed", amount: rupees(offering.amountPaise), min: "", max: "" }
        : { mode: "custom", amount: "", min: rupees(offering.minPaise), max: rupees(offering.maxPaise) },
  };
  const amountText = offering.amountPaise !== null ? formatMoney(offering.amountPaise) : tp("offerings.custom", { min: formatMoney(offering.minPaise), max: formatMoney(offering.maxPaise) });
  const description = locale === "hi" && offering.descriptionHi ? offering.descriptionHi : offering.description;
  return (
    <Card>
      <Text style={{ color: theme.text, fontSize: 17, fontWeight: "700" }}>{name}</Text>
      <Text style={{ color: theme.textMuted, fontSize: 15, marginBottom: spacing.xs }}>{amountText}</Text>
      <View style={{ flexDirection: "row" }}>
        <Pill tone={offering.isActive ? "ok" : "muted"}>{offering.isActive ? tp("offerings.active") : tp("offerings.pausedBadge")}</Pill>
      </View>
      {description ? <Body muted>{description}</Body> : null}
      <PendingRequests refs={offering.pendingRequests} />
      {notice ? <Banner tone="ok">{notice}</Banner> : null}
      {editing ? (
        <EditText offering={offering} onCancel={() => setEditing(false)} onSaved={() => { setEditing(false); setNotice(tp("offerings.textSaved")); onChanged(); }} />
      ) : caps.canDecide ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
          <BigButton compact variant="secondary" label={offering.isActive ? tp("offerings.pause") : tp("offerings.resume")} disabled={!caps.canWriteNow || busy} onPress={() => void toggle()} />
          <BigButton compact variant="ghost" label={tp("offerings.editText")} disabled={!caps.canWriteNow} onPress={() => setEditing(true)} />
          <BigButton compact variant="ghost" label={tp("offerings.requestAmount")} disabled={!caps.canWriteNow} onPress={() => onRequestAmount(target)} />
        </View>
      ) : null}
      {offering.isActive && caps.canDecide ? <Body muted>{tp("offerings.pauseExplain")}</Body> : null}
      {error ? <Banner tone="error">{error}</Banner> : null}
    </Card>
  );
}

/** Pause/resume and edit text directly; amounts and new offerings by request. */
export default function Offerings() {
  const { tp } = useT();
  const { api, caps } = usePortal();
  const load = useCallback(() => api.offerings.list(), [api]);
  const { state, reload, refresh } = useLoad(load);
  const [creating, setCreating] = useState(false);
  const [amountFor, setAmountFor] = useState<RequestTarget | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <PortalScreen>
      <H1>{tp("offerings.title")}</H1>
      <Body muted>{tp("offerings.lead")}</Body>
      <View style={{ height: 12 }} />
      <WriteNotice />
      {notice ? <Banner tone="ok">{notice}</Banner> : null}
      {caps.canDecide ? <BigButton label={tp("offerings.requestNew")} disabled={!caps.canWriteNow} onPress={() => setCreating(true)} /> : null}
      <LoadBoundary state={state} onRetry={reload}>
        {({ items }) => (items.length === 0 ? <EmptyState>{tp("offerings.empty")}</EmptyState> : <View>{items.map((o) => <OfferingCard key={o.id} offering={o} onChanged={() => void refresh()} onRequestAmount={setAmountFor} />)}</View>)}
      </LoadBoundary>
      <RequestSheet visible={creating} kind="offering_create" onClose={() => setCreating(false)} onFiled={() => { setNotice(tp("offerings.requestFiled")); void refresh(); }} />
      <RequestSheet visible={amountFor !== null} kind="offering_change_amount" target={amountFor ?? undefined} onClose={() => setAmountFor(null)} onFiled={() => { setNotice(tp("offerings.requestFiled")); void refresh(); }} />
    </PortalScreen>
  );
}
