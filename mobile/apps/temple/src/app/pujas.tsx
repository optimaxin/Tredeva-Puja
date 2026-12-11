import { useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { spacing } from "@tredeva/shared";
import { useTheme } from "@tredeva/app-kit";
import { EmptyState, LoadBoundary, PendingRequests, PortalScreen, WriteNotice } from "../components/portal";
import { RequestSheet, type RequestTarget } from "../components/request-sheet";
import { SlotCreateForm } from "../components/slots";
import { Banner, BigButton, Body, Card, H1, Pill } from "../components/ui";
import type { PortalPuja } from "../lib/types";
import { usePortal } from "../state/portal";
import { useAction, useLoad } from "../state/use-load";
import { pickName, useT } from "../strings";

function PujaCard({ puja, onChanged, onRequestPrice }: { puja: PortalPuja; onChanged: () => void; onRequestPrice: (t: RequestTarget) => void }) {
  const { tp, err, locale } = useT();
  const theme = useTheme();
  const router = useRouter();
  const { api, caps } = usePortal();
  const { busy, error, run } = useAction(err);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const name = pickName(puja.name, puja.nameHi, locale);
  async function toggle() {
    const next = !puja.isActive;
    const r = await run(() => api.pujas.update(puja.id, { isActive: next }));
    if (r.ok) {
      setNotice(next ? tp("pujas.resumed") : tp("pujas.paused"));
      onChanged();
    }
  }
  return (
    <Card>
      <Text style={{ color: theme.text, fontSize: 17, fontWeight: "700" }}>{name}</Text>
      <View style={{ flexDirection: "row", marginVertical: spacing.xs }}>
        <Pill tone={puja.isActive ? "ok" : "muted"}>{puja.isActive ? tp("pujas.active") : tp("pujas.pausedBadge")}</Pill>
      </View>
      <Body muted>{`${tp("pujas.capacity", { count: puja.capacity })} · ${puja.viewingModes.map((m) => tp(`pujas.mode.${m}`)).join(", ")} · ${tp("pujas.upcoming", { count: puja.upcomingSlots })}`}</Body>
      <PendingRequests refs={puja.pendingRequests} />
      {notice ? <Banner tone="ok">{notice}</Banner> : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: spacing.sm }}>
        <BigButton compact variant="secondary" label={tp("pujas.viewSlots")} onPress={() => router.push("/(tabs)/slots" as never)} />
        {caps.canDecide ? (
          <>
            <BigButton compact variant="secondary" label={puja.isActive ? tp("pujas.pause") : tp("pujas.resume")} disabled={!caps.canWriteNow || busy} onPress={() => void toggle()} />
            <BigButton compact variant="ghost" label={tp("pujas.addSlot")} disabled={!caps.canWriteNow} onPress={() => setAdding((v) => !v)} />
            <BigButton compact variant="ghost" label={tp("pujas.requestPrice")} disabled={!caps.canWriteNow} onPress={() => onRequestPrice({ id: puja.id, label: name, currentPrice: String(puja.pricePaise / 100) })} />
          </>
        ) : null}
      </View>
      {puja.isActive && caps.canDecide ? <Body muted>{tp("pujas.pauseExplain")}</Body> : null}
      {adding && caps.canWriteNow ? (
        <SlotCreateForm puja={puja} onCancel={() => setAdding(false)} onCreated={() => { setAdding(false); setNotice(tp("pujas.slotCreated")); onChanged(); }} />
      ) : null}
      {error ? <Banner tone="error">{error}</Banner> : null}
    </Card>
  );
}

/** Pause/resume and new slots directly; new pujas and prices by request. */
export default function Pujas() {
  const { tp } = useT();
  const { api, caps } = usePortal();
  const load = useCallback(() => api.pujas.list(), [api]);
  const { state, reload, refresh } = useLoad(load);
  const [creating, setCreating] = useState(false);
  const [priceFor, setPriceFor] = useState<RequestTarget | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <PortalScreen>
      <H1>{tp("pujas.title")}</H1>
      <Body muted>{tp("pujas.lead")}</Body>
      <View style={{ height: 12 }} />
      <WriteNotice />
      {notice ? <Banner tone="ok">{notice}</Banner> : null}
      {caps.canDecide ? <BigButton label={tp("pujas.requestNew")} disabled={!caps.canWriteNow} onPress={() => setCreating(true)} /> : null}
      <LoadBoundary state={state} onRetry={reload}>
        {({ items }) => (items.length === 0 ? <EmptyState>{tp("pujas.empty")}</EmptyState> : <View>{items.map((p) => <PujaCard key={p.id} puja={p} onChanged={() => void refresh()} onRequestPrice={setPriceFor} />)}</View>)}
      </LoadBoundary>
      <RequestSheet visible={creating} kind="puja_create" onClose={() => setCreating(false)} onFiled={() => { setNotice(tp("pujas.requestFiled")); void refresh(); }} />
      <RequestSheet visible={priceFor !== null} kind="puja_change_price" target={priceFor ?? undefined} onClose={() => setPriceFor(null)} onFiled={() => { setNotice(tp("pujas.requestFiled")); void refresh(); }} />
    </PortalScreen>
  );
}
